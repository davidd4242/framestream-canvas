#!/usr/bin/env python3
"""Local standing-illustration landmarks. No network or generative inference."""

import json
from pathlib import Path
import sys

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

POSE_MODEL = 'dw-ll_ucoco_384.onnx'
FACE_MODEL = 'anime-face-v1.4-n.onnx'
MAX_SIDE = 2000


def session(path):
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 4
    settings.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), sess_options=settings, providers=['CPUExecutionProvider'])


def oriented_pixels(source):
    with Image.open(source) as image:
        if image.width * image.height > 120_000_000:
            raise ValueError('image too large')
        image = ImageOps.exif_transpose(image)
        size = image.size
        image.thumbnail((MAX_SIDE, MAX_SIDE))
        rgba = image.convert('RGBA')
        white = Image.new('RGBA', rgba.size, 'white')
        white.alpha_composite(rgba)
        return np.asarray(white.convert('RGB'))[:, :, ::-1].copy(), size


def foreground(image):
    corners = np.concatenate([image[ys, xs].reshape(-1, 3)
                              for ys in (slice(0, 5), slice(-5, None))
                              for xs in (slice(0, 5), slice(-5, None))])
    bg = np.median(corners.astype(np.int16), axis=0)
    # This refinement assumes a largely uniform background.
    if np.percentile(np.abs(corners - bg).sum(axis=1), 90) > 32:
        return None
    difference = np.abs(image.astype(np.int16) - bg).sum(axis=2)
    return cv2.morphologyEx(np.uint8(difference > 30), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0


def detect_face(graph, image):
    height, width = image.shape[:2]
    side = 640
    scale = side / max(width, height)
    dx, dy = (side - width * scale) / 2, (side - height * scale) / 2
    affine = np.array([[scale, 0, dx], [0, scale, dy]])
    thumb = cv2.warpAffine(image, affine, (side, side), borderValue=(114, 114, 114))
    inp = np.ascontiguousarray(thumb[:, :, ::-1].transpose(2, 0, 1)[None], dtype=np.float32) / 255
    (result,) = graph.run(None, {graph.get_inputs()[0].name: inp})
    candidates = result[0].T
    candidates = candidates[candidates[:, 4] >= .49]
    if not len(candidates):
        return []
    boxes = candidates[:, :4].copy()
    boxes[:, :2] -= boxes[:, 2:] / 2
    selected = cv2.dnn.NMSBoxes(boxes.tolist(), candidates[:, 4].tolist(), .49, .45)
    faces = []
    for index in np.asarray(selected).reshape(-1):
        x, y, w, h = boxes[index]
        faces.append((np.array([x-dx, y-dy, x+w-dx, y+h-dy]) / scale, float(candidates[index, 4])))
    return faces


def detect_pose(graph, image, low, high):
    _, _, in_h, in_w = graph.get_inputs()[0].shape
    center = (low + high) / 2
    canvas = np.array([in_w, in_h])
    results = []
    for padding in (1.07, 1.18, 1.25):
        scale = np.max((high - low) / canvas) * padding
        start = center - canvas * scale / 2
        affine = np.array([[1/scale, 0, -start[0]/scale], [0, 1/scale, -start[1]/scale]])
        thumb = cv2.warpAffine(image, affine, tuple(canvas))
        inp = (thumb.astype(np.float32) - [123.675, 116.28, 103.53]) / [58.395, 57.12, 57.375]
        inp = np.ascontiguousarray(inp.transpose(2, 0, 1)[None], dtype=np.float32)
        px, py = graph.run(None, {graph.get_inputs()[0].name: inp})
        points = np.column_stack((px[0].argmax(axis=1), py[0].argmax(axis=1)))
        scores = np.minimum(px[0].max(axis=1), py[0].max(axis=1))
        results.append(np.column_stack((points * scale / 2 + start, scores)))
    return np.median(results, axis=0)


def crown(image, mask, face):
    x0, y0, x1, y1 = face
    center = (x0 + x1) / 2
    wide = x1 - x0
    minimum = max(0, int(y0 - .85 * wide))
    maximum = int(y0 + .20 * wide)
    left, right = round(center - .29 * wide), round(center + .29 * wide)
    left, right = max(0, left), min(image.shape[1], right)
    if right <= left or maximum <= minimum:
        return None
    b, g, r = np.moveaxis(image[minimum:maximum, left:right].astype(np.int16), -1, 0)
    explicit = (r-g > 42) & (r-b > 38) & (g-b < 27)
    explicit = cv2.morphologyEx(np.uint8(explicit), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(explicit, 8)
    for index in np.argsort(stats[1:, cv2.CC_STAT_AREA])[::-1] + 1:
        _, y, _, height, area = stats[index]
        root = y + minimum
        if not (y0-.65*wide < root < y0-.20*wide and height > .24*wide and area > wide*wide*.015):
            continue
        first_strip = np.where(labels[y:y+max(3, round(wide*.028))] == index)[1]
        return np.array([(left + float(np.median(first_strip)) + center) / 2, root], float), .72
    # Project only a central strip so isolated cat ears, pins and horns do not
    # define the crown. Require that the foreground persists below the cap.
    shrink = round((right-left)*.11)
    projection = mask[minimum:maximum, left+shrink:right-shrink].mean(axis=1)
    rows = np.flatnonzero(projection >= .69)
    for row in rows:
        if np.mean(projection[row:row+10]) >= .72:
            return np.array([center - .035*wide, minimum+row+2]), .59
    return None


def leg_ends(mask, pose, face, height):
    rows = np.flatnonzero(mask.any(axis=1))
    y_min = rows.max() - height*.22
    body_x = np.mean(pose[[5, 6, 11, 12], 0])
    center = (body_x + (face[0]+face[2])/2) / 2
    floor = np.where(mask & (np.arange(len(mask))[:, None] > y_min), np.arange(len(mask))[:,None], -1).max(axis=0)
    ankles = pose[[15,16]][np.argsort(pose[[15,16],0])]
    width = mask.shape[1]
    if ankles[1,0]-ankles[0,0] >= height*.06 and np.min(ankles[:,1]) >= rows.max()-height*.23:
        bounds = [(max(0, round(x-height*.085)), min(width, round(x+height*.085))) for x in ankles[:,0]]
        split = int(ankles[:,0].mean())
        bounds = [(bounds[0][0], min(bounds[0][1],split)), (max(bounds[1][0],split), bounds[1][1])]
        feet = [sole_range(floor,start,end,height) for start,end in bounds]
        if all(foot is not None for foot in feet) and abs(feet[0][1]-feet[1][1]) < height*.073:
            return feet
    # If the pose graph puts both ankles on the same leg or cape, anchor the
    # strongest terminal in the central corridor. A stepped neighboring edge
    # can identify the rear sole of overlapping feet.
    left, right = max(0, round(center-height*.11)), min(width, round(center+height*.095))
    primary = sole_range(floor,left,right,height)
    if primary is None:
        return None
    step = max(3, round(height*.004))
    peak_x, deepest = map(int, primary)
    candidates = []
    for direction in (-1, 1):
        for dx in range(round(height*.023), round(height*.060)):
            x = peak_x + dx * direction
            ahead = x + step * direction
            if not (left <= x < right and left <= ahead < right):
                break
            y = floor[x]
            if deepest-height*.08 < y < deepest-height*.021 and y-floor[ahead] > height*.008:
                scale = deepest-y
                candidates.append((abs(scale - height*.043) + dx*.22,x,y))
    if not candidates:
        return None
    _, x, y = min(candidates)
    return sorted([primary, np.array([x,y])], key=lambda p: p[0])


def sole_range(floor, left, right, height):
    if right <= left:
        return None
    band = floor[left:right]
    deepest = int(band.max())
    if deepest < 0:
        return None
    bottom = np.flatnonzero(band >= deepest-max(2,int(height*.003)))
    if len(bottom) < 3:
        return None
    return np.array([round(float(np.median(bottom))) + left, deepest])


def face_points(image, face, pose, top):
    x0, y0, x1, y1 = face
    fw, fh = x1-x0, y1-y0
    cx = (x0+x1)/2
    cy = y1-.076*fh
    # The jaw starts at the cheek's brightness. A dark neck or choker can
    # have a stronger edge just below the jaw, so discount that transition.
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
    row0, row1 = max(3, round(cy-.045*fh)), min(len(gray)-3, round(cy+.045*fh)+1)
    xs = slice(max(0,round(cx-.06*fw)), min(image.shape[1],round(cx+.06*fw)))
    if row1 > row0 and xs.stop > xs.start:
        above = gray[row0-3:row1-3,xs]
        edge = np.median(above-gray[row0+3:row1+3,xs], axis=1)
        cheek_start = max(0, round(cy-.095*fh))
        cheek_end = max(cheek_start+1, round(cy-.065*fh))
        cheek = np.median(gray[cheek_start:cheek_end,xs])
        darker = np.maximum(0, cheek - np.median(above, axis=1))
        signal = edge - darker - np.abs(np.arange(row0,row1)-cy)
        if signal.max() > 13:
            cy = .38*float(row0+signal.argmax()) + .62*cy
    # The iBUG point pattern from COCO-WholeBody is used if it agrees with
    # the anime face rectangle. Otherwise project a conservative pattern
    # inside the rectangle and retain the lower confidence.
    chin = np.array([cx,cy])
    jaw = pose[31]
    if abs(jaw[0]-cx) < .20*fw and abs(jaw[1]-cy) < .15*fh:
        chin[0] = cx*.58+jaw[0]*.42
    local = pose[23:91]
    eye_group = local[36:48]
    trusted = .27*fh < np.mean(eye_group[:,1])-y0 < .65*fh and np.ptp(eye_group[:,0]) > .3*fw
    points = {'chin': (*chin,.70)}
    for side, index, sign in (('L',36,-1),('R',42,1)):
        section = local[index:index+6]
        if trusted:
            center = section[:,:2].mean(axis=0)
            # Human landmark training underestimates the outer corner on
            # stylized eyes. Use the crop center to control this expansion.
            dx = center[0]-cx
            center[0] += np.sign(dx)*fw*.04
            baseline = max(center[1], y0+fh*.40)
            span = fw*.145
            ec = .52
        else:
            center = np.array([cx + sign*.23*fw,y0+.44*fh])
            baseline = center[1]
            span = fw*.14
            ec = .36
        points.update({
            f'eye{side}Out': (center[0]+sign*span,baseline-fh*.025,ec),
            f'eye{side}In': (center[0]-sign*span*.70,baseline+fh*.02,ec),
            f'eye{side}Top': (center[0],baseline-fh*.046,ec),
            f'eye{side}Bottom': (center[0],baseline+fh*.12,ec),
            'face'+side: (cx+sign*fw*.40,baseline+fh*.115,.49),
        })
    mouth = np.median(local[48:68,:2], axis=0)
    if not (x0+.22*fw < mouth[0] < x1-.19*fw and cy-.31*fh < mouth[1] < cy-.075*fh):
        mouth = [chin[0],cy-.19*fh]
    points['mouth'] = (*mouth, .49)
    points['headTop'] = (*top[0],top[1])
    points['neck'] = (chin[0],cy+.19*fh,.47)
    return points


def body_points(pose, points, feet):
    crown_y = points['headTop'][1]
    neck_x, neck_y, _ = points['neck']
    sole_y = np.mean([p[1] for p in feet])
    stature = sole_y-crown_y
    shoulders = sorted(pose[[5,6]],key=lambda p:p[0])
    hips = sorted(pose[[11,12]],key=lambda p:p[0])
    knees = sorted(pose[[13,14]],key=lambda p:p[0])
    expected_hip = neck_y+.30*(sole_y-neck_y)
    for index, side in enumerate(('L','R')):
        sx,sy,_ = shoulders[index]
        hx,hy,hc = hips[index]
        kx,ky,kc = knees[index]
        fx,fy = feet[index]
        sign = -1 if index == 0 else 1
        shoulder_y = np.clip(sy,neck_y+stature*.013,neck_y+stature*.026)
        shoulder_x = neck_x + sign*np.clip(abs(sx-neck_x),stature*.06,stature*.11)
        hy = np.clip(hy,expected_hip-stature*.025,expected_hip+stature*.006)
        hx = neck_x + sign*np.clip(abs(hx-neck_x),stature*.041,stature*.065)
        knee_y = hy+.41*(fy-hy)
        knee_y = float(np.clip(ky,knee_y-stature*.025,knee_y+stature*.010))
        support = (hx+fx)/2
        knee_x = np.clip(kx,support-stature*.024,support+stature*.024)
        points['shoulder'+side] = (shoulder_x,shoulder_y,.51)
        points['hip'+side] = (hx,hy,.37 if hc < .5 else .45)
        points['knee'+side] = (knee_x,knee_y,.43 if kc < .5 else .56)
        points['foot'+side] = (fx,fy,.79)


def recognize(image, model_dir):
    height,width = image.shape[:2]
    mask = foreground(image)
    if mask is None or not .008 < mask.mean() < .72:
        return {}
    yy,xx = np.where(mask)
    low = np.array([np.percentile(xx,.3),np.percentile(yy,.25)])
    high = np.array([np.percentile(xx,99.7),np.percentile(yy,99.75)])
    span = high[1]-low[1]
    if span < height*.48:
        return {}
    face_graph = session(model_dir / FACE_MODEL)
    faces = detect_face(face_graph,image)
    if len(faces) != 1:
        return {}
    # Refine at larger pixel scale on the upper part, after ruling out a
    # multi-person composition on the full image.
    refined = detect_face(face_graph,image[:round(height*.55)])
    face, _ = (refined if len(refined) == 1 else faces)[0]
    if not (.065*span < face[3]-face[1] < .27*span and
            face[3] < low[1]+.39*span):
        return {}
    top = crown(image,mask,face)
    if top is None:
        return {}
    pose = detect_pose(session(model_dir / POSE_MODEL), image, low, high)
    feet = leg_ends(mask,pose,face,span)
    points = face_points(image,face,pose,top)
    if feet is not None:
        body_points(pose,points,feet)
    normalized = {}
    for name,(x,y,confidence) in points.items():
        if np.isfinite([x,y,confidence]).all() and 0 <= x < width and 0 <= y < height:
            normalized[name] = [round(float(x/width),5),round(float(y/height),5),confidence]
    return normalized


def main():
    source, model_dir = map(Path,sys.argv[1:3])
    cv2.setNumThreads(2)
    ort.disable_telemetry_events()
    pixels,size = oriented_pixels(source)
    points = recognize(pixels,model_dir)
    print(json.dumps({'width':size[0],'height':size[1],'points':points},allow_nan=False))


if __name__ == '__main__':
    main()
