// Offline geometry worker for bake-mannequin.py. Coordinates are in voxel units.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <vector>

struct Vec {
    double data[3];
    double operator[](int axis) const { return data[axis]; }
    double& operator[](int axis) { return data[axis]; }
};

Vec operator-(Vec a, Vec b) {
    return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
}

Vec operator*(Vec a, double factor) {
    return {a[0] * factor, a[1] * factor, a[2] * factor};
}

double dot(Vec a, Vec b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

double squared(Vec a) { return dot(a, a); }

struct Bounds {
    static constexpr double inf = std::numeric_limits<double>::infinity();
    Vec lo{inf, inf, inf};
    Vec hi{-inf, -inf, -inf};

    void include(Vec point) {
        for (int axis = 0; axis < 3; ++axis) {
            lo[axis] = std::min(lo[axis], point[axis]);
            hi[axis] = std::max(hi[axis], point[axis]);
        }
    }

    double distanceSquared(Vec point) const {
        double result = 0;
        for (int axis = 0; axis < 3; ++axis) {
            double offset = std::max({lo[axis] - point[axis], point[axis] - hi[axis], 0.0});
            result += offset * offset;
        }
        return result;
    }
};

struct Triangle {
    Vec a, b, c, ab, ac;
    Bounds bounds;
    Vec center;

    Triangle(Vec a, Vec b, Vec c) : a(a), b(b), c(c), ab(b - a), ac(c - a) {
        bounds.include(a);
        bounds.include(b);
        bounds.include(c);
        for (int axis = 0; axis < 3; ++axis)
            center[axis] = (a[axis] + b[axis] + c[axis]) / 3;
    }

    // Find the nearest feature in the triangle's vertex, edge, or face regions.
    double distanceSquared(Vec point) const {
        Vec ap = point - a;
        double d1 = dot(ab, ap), d2 = dot(ac, ap);
        if (d1 <= 0 && d2 <= 0) return squared(ap);

        Vec bp = point - b;
        double d3 = dot(ab, bp), d4 = dot(ac, bp);
        if (d3 >= 0 && d4 <= d3) return squared(bp);

        double vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0)
            return squared(ap - ab * (d1 / (d1 - d3)));

        Vec cp = point - c;
        double d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) return squared(cp);

        double vb = d5 * d2 - d1 * d6;
        if (vb <= 0 && d2 >= 0 && d6 <= 0)
            return squared(ap - ac * (d2 / (d2 - d6)));

        double va = d3 * d6 - d5 * d4;
        if (va <= 0 && d4 >= d3 && d5 >= d6)
            return squared(bp - (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))));

        double inverse = 1 / (va + vb + vc);
        return squared(ap - ab * (vb * inverse) - ac * (vc * inverse));
    }
};

struct Node {
    Bounds bounds;
    int start = 0, end = 0;
    int left = -1, right = -1;
};

class TriangleTree {
    std::vector<Triangle>& triangles;
    std::vector<Node> nodes;

    int build(int start, int end) {
        Node node;
        Bounds centers;
        for (int index = start; index < end; ++index) {
            const Triangle& triangle = triangles[index];
            node.bounds.include(triangle.bounds.lo);
            node.bounds.include(triangle.bounds.hi);
            centers.include(triangle.center);
        }
        int index = static_cast<int>(nodes.size());
        nodes.push_back(node);
        if (end - start <= 6) {
            nodes[index].start = start;
            nodes[index].end = end;
            return index;
        }
        Vec spread = centers.hi - centers.lo;
        int axis = std::max_element(spread.data, spread.data + 3) - spread.data;
        int middle = start + (end - start) / 2;
        std::nth_element(triangles.begin() + start, triangles.begin() + middle, triangles.begin() + end,
                         [axis](const Triangle& a, const Triangle& b) {
                             return a.center[axis] < b.center[axis];
                         });
        int left = build(start, middle);
        int right = build(middle, end);
        nodes[index].left = left;
        nodes[index].right = right;
        return index;
    }

    void nearest(int index, Vec point, double& best) const {
        const Node& node = nodes[index];
        if (node.left == -1) {
            for (int i = node.start; i < node.end; ++i)
                best = std::min(best, triangles[i].distanceSquared(point));
            return;
        }
        int first = node.left, second = node.right;
        double firstBound = nodes[first].bounds.distanceSquared(point);
        double secondBound = nodes[second].bounds.distanceSquared(point);
        if (secondBound < firstBound) {
            std::swap(first, second);
            std::swap(firstBound, secondBound);
        }
        if (firstBound < best) nearest(first, point, best);
        if (secondBound < best) nearest(second, point, best);
    }

public:
    explicit TriangleTree(std::vector<Triangle>& triangles) : triangles(triangles) {
        build(0, static_cast<int>(triangles.size()));
    }

    double distance(Vec point, double limit) const {
        double best = limit * limit;
        if (nodes.front().bounds.distanceSquared(point) < best) nearest(0, point, best);
        return std::sqrt(best);
    }
};

struct Grid {
    std::array<int, 3> dimensions;
    std::size_t index(int x, int y, int z) const {
        return (static_cast<std::size_t>(z) * dimensions[1] + y) * dimensions[0] + x;
    }
    std::size_t size() const {
        return static_cast<std::size_t>(dimensions[0]) * dimensions[1] * dimensions[2];
    }
};

struct Projected {
    double u, v, depth;
};

double edge(Projected a, Projected b, double u, double v) {
    return (a.u - u) * (b.v - v) - (a.v - v) * (b.u - u);
}

bool coversEdge(double value, Projected a, Projected b) {
    // Half-open edges avoid counting a shared diagonal twice.
    return value > 0 || (value == 0 && (a.v < b.v || (a.v == b.v && a.u > b.u)));
}

void voteAlongAxis(const std::vector<Triangle>& triangles, Grid grid, int axis,
                   std::vector<std::int8_t>& votes) {
    int uAxis = (axis + 1) % 3, vAxis = (axis + 2) % 3;
    int width = grid.dimensions[uAxis], height = grid.dimensions[vAxis];
    std::vector<std::vector<double>> crossings(width * height);
    auto project = [=](Vec point) -> Projected { return {point[uAxis], point[vAxis], point[axis]}; };

    for (const Triangle& triangle : triangles) {
        Projected a = project(triangle.a), b = project(triangle.b), c = project(triangle.c);
        double area = edge(a, b, c.u, c.v);
        if (area == 0) continue;
        if (area < 0) {
            std::swap(b, c);
            area = -area;
        }
        // Offset the rays from grid-aligned edges and tangencies by a negligible,
        // fixed fraction of a voxel. Distances still use the unshifted samples.
        constexpr double du = 1e-6, dv = 2e-6;
        int uLo = std::max(0, static_cast<int>(std::ceil(triangle.bounds.lo[uAxis] - du)));
        int uHi = std::min(width - 1, static_cast<int>(std::floor(triangle.bounds.hi[uAxis] - du)));
        int vLo = std::max(0, static_cast<int>(std::ceil(triangle.bounds.lo[vAxis] - dv)));
        int vHi = std::min(height - 1, static_cast<int>(std::floor(triangle.bounds.hi[vAxis] - dv)));
        for (int v = vLo; v <= vHi; ++v) {
            for (int u = uLo; u <= uHi; ++u) {
                double wa = edge(b, c, u + du, v + dv);
                double wb = edge(c, a, u + du, v + dv);
                double wc = edge(a, b, u + du, v + dv);
                if (coversEdge(wa, b, c) && coversEdge(wb, c, a) && coversEdge(wc, a, b))
                    crossings[v * width + u].push_back((wa * a.depth + wb * b.depth + wc * c.depth) / area);
            }
        }
    }

    std::array<int, 3> point{};
    for (int v = 0; v < height; ++v) {
        point[vAxis] = v;
        for (int u = 0; u < width; ++u) {
            point[uAxis] = u;
            auto& hits = crossings[v * width + u];
            // An odd total means the two ray directions disagree at every sample.
            if (hits.size() % 2) continue;
            std::sort(hits.begin(), hits.end());
            auto hit = hits.begin();
            for (int depth = 0; depth < grid.dimensions[axis]; ++depth) {
                while (hit != hits.end() && *hit <= depth) ++hit;
                point[axis] = depth;
                votes[grid.index(point[0], point[1], point[2])] += (hit - hits.begin()) % 2 ? 1 : -1;
            }
        }
    }
}

int main(int argc, char** argv) {
    if (argc != 6) return 1;
    const Grid grid{{std::stoi(argv[1]), std::stoi(argv[2]), std::stoi(argv[3])}};
    const double limit = std::stod(argv[4]);
    const int count = std::stoi(argv[5]);
    std::vector<Triangle> triangles;
    triangles.reserve(count);
    std::ios::sync_with_stdio(false);
    for (int i = 0; i < count; ++i) {
        std::array<double, 9> values;
        if (!std::cin.read(reinterpret_cast<char*>(values.data()), sizeof(values))) return 1;
        triangles.emplace_back(Vec{values[0], values[1], values[2]}, Vec{values[3], values[4], values[5]},
                               Vec{values[6], values[7], values[8]});
    }

    std::vector<std::int8_t> votes(grid.size(), 0);
    for (int axis = 0; axis < 3; ++axis) voteAlongAxis(triangles, grid, axis, votes);

    const TriangleTree tree(triangles);
    std::vector<std::uint8_t> output(grid.size());
    for (int z = 0; z < grid.dimensions[2]; ++z) {
        for (int y = 0; y < grid.dimensions[1]; ++y) {
            for (int x = 0; x < grid.dimensions[0]; ++x) {
                Vec point{static_cast<double>(x), static_cast<double>(y), static_cast<double>(z)};
                auto index = grid.index(x, y, z);
                int magnitude = std::lround(127 * tree.distance(point, limit) / limit);
                // A tied vote is exterior. Open meshes may have ambiguous interiors.
                output[index] = 128 + (votes[index] > 0 ? -magnitude : magnitude);
            }
        }
    }
    if (!std::cout.write(reinterpret_cast<const char*>(output.data()), output.size())) return 1;
}
