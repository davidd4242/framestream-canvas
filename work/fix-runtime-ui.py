"""Apply non-visual fallback fixes to a UI candidate."""

from pathlib import Path
import sys

p = Path(sys.argv[1])
original = p.read_text()
s = original

previous = """      result.status = 'waiting';
      setSelection('node',result.id);
      reveal(result);"""
current = """      result.status = 'waiting';
      result.error = '';
      setSelection('node',result.id);
      renderGraph();
      renderDetails();
      reveal(result);"""
if previous in s:
    s = s.replace(previous, current, 1)

previous = """    const sources = await Promise.all(refs.map(async (ref,index) => {
      let image = {};
      if (ref.dataUrl || ref.url) {
        try { image = await R.resolveImage(ref); }
        catch (error) { report(error); }
      }
      return G.addNode(state,'reference',{...ref,...image,name:ref.name || image.name,x:0,y:index*232,example});
    }));"""
current = """    const hydrated = await Promise.all(refs.map(async (ref) => {
      if (!ref.dataUrl && !ref.url) return {};
      try { return await R.resolveImage(ref); }
      catch (error) { report(error); return {}; }
    }));
    const sources = refs.map((ref,index) => {
      const image = hydrated[index];
      return G.addNode(state,'reference',{...image,name:ref.name || image.name,x:0,y:index*232,example});
    });"""
if previous in s:
    s = s.replace(previous, current, 1)

previous = """      Object.assign(output,{...resultImage,example,name:seed.result.name||output.name,status:resultImage?'ready':'waiting',y:generator.y+12});"""
current = """      if (seed.result.name) G.renameNode(state,output.id,seed.result.name);
      const {dataUrl,width,height} = resultImage ?? {};
      Object.assign(output,{dataUrl,width,height,example,status:resultImage?'ready':'waiting',y:generator.y+12});"""
if previous in s:
    s = s.replace(previous, current, 1)

if s != original:
    p.write_text(s)
    print(f"Fixed fallback paths in {p}")
