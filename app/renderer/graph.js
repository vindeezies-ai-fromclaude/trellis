// A small force-directed graph on a canvas.
// World coordinates are centred on 0,0; the camera pans and zooms over them.

const SPRING = 0.012;
const REPULSION = 1500;
const DAMPING = 0.86;
const GRAVITY = 0.004;
const REST_LENGTH = 92;

export class GraphView {
  constructor(canvas, { onOpen } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onOpen = onOpen || (() => {});
    this.nodes = [];
    this.edges = [];
    this.camera = { x: 0, y: 0, scale: 1 };
    this.hover = null;
    this.drag = null;
    this.pointer = null;
    this.running = false;
    this.frame = 0;
    this.width = 0;
    this.height = 0;
    this.colors = {};

    this.bind();
  }

  bind() {
    const canvas = this.canvas;

    canvas.addEventListener('pointerdown', (event) => {
      const node = this.hitTest(event);
      if (node) {
        this.drag = { node, moved: false, startX: event.clientX, startY: event.clientY };
      } else {
        this.drag = { node: null, moved: false, startX: event.clientX, startY: event.clientY };
        this.drag.cameraStart = { x: this.camera.x, y: this.camera.y };
      }
      canvas.setPointerCapture(event.pointerId);
    });

    canvas.addEventListener('pointermove', (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
      if (!this.drag) {
        this.hover = this.hitTest(event);
        canvas.style.cursor = this.hover ? 'pointer' : 'grab';
        this.draw();
        return;
      }
      const dx = event.clientX - this.drag.startX;
      const dy = event.clientY - this.drag.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this.drag.moved = true;

      if (this.drag.node) {
        const world = this.toWorld(event);
        this.drag.node.x = world.x;
        this.drag.node.y = world.y;
        this.drag.node.vx = 0;
        this.drag.node.vy = 0;
        this.wake();
      } else {
        this.camera.x = this.drag.cameraStart.x + dx;
        this.camera.y = this.drag.cameraStart.y + dy;
        this.draw();
      }
    });

    canvas.addEventListener('pointerup', () => {
      if (this.drag && !this.drag.moved) {
        if (this.drag.node) this.onOpen(this.drag.node.id);
        else if (!this.drag.node) {
          this.hover = null;
          this.draw();
        }
      }
      this.drag = null;
    });

    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.0016);
        this.camera.scale = Math.min(2.6, Math.max(0.32, this.camera.scale * factor));
        this.draw();
      },
      { passive: false }
    );

    window.addEventListener('resize', () => this.resize());
  }

  readColors() {
    const style = getComputedStyle(document.documentElement);
    this.colors = {
      ink: style.getPropertyValue('--ink').trim() || '#1e1c18',
      faint: style.getPropertyValue('--ink-faint').trim() || '#8b8578',
      line: style.getPropertyValue('--line-strong').trim() || '#d3cab5',
      accent: style.getPropertyValue('--accent').trim() || '#3f7355',
    };
  }

  setData(notes) {
    const byPath = new Map(notes.map((note) => [note.path, note]));
    const previous = new Map(this.nodes.map((node) => [node.id, node]));
    const radius = Math.max(180, Math.min(420, notes.length * 14));

    this.nodes = notes.map((note, index) => {
      const angle = (index / Math.max(1, notes.length)) * Math.PI * 2;
      const existing = previous.get(note.path);
      return {
        id: note.path,
        title: note.title,
        degree: (note.linksOut || []).length + (note.backlinks || []).length,
        isSkill: Boolean(note.isSkill),
        x: existing ? existing.x : Math.cos(angle) * radius + (Math.random() - 0.5) * 40,
        y: existing ? existing.y : Math.sin(angle) * radius + (Math.random() - 0.5) * 40,
        vx: 0,
        vy: 0,
      };
    });

    const index = new Map(this.nodes.map((node) => [node.id, node]));
    const seen = new Set();
    this.edges = [];
    for (const note of notes) {
      for (const target of note.linksOut || []) {
        if (!byPath.has(target)) continue;
        const key = [note.path, target].sort().join('::');
        if (seen.has(key)) continue;
        seen.add(key);
        this.edges.push({ a: index.get(note.path), b: index.get(target) });
      }
    }

    this.camera = { x: 0, y: 0, scale: 1 };
    this.resize();
    this.wake();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.readColors();
    this.draw();
  }

  toWorld(event) {
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left - this.width / 2 - this.camera.x;
    const py = event.clientY - rect.top - this.height / 2 - this.camera.y;
    return { x: px / this.camera.scale, y: py / this.camera.scale };
  }

  hitTest(event) {
    const point = this.toWorld(event);
    let best = null;
    let bestDistance = Infinity;
    for (const node of this.nodes) {
      const distance = Math.hypot(node.x - point.x, node.y - point.y);
      const limit = this.radiusOf(node) + 6;
      if (distance < limit && distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }

  radiusOf(node) {
    return 3.2 + Math.min(5, Math.sqrt(node.degree) * 1.9);
  }

  wake() {
    if (this.running) return;
    this.running = true;
    this.settle();
  }

  settle() {
    const stop = () => {
      this.running = false;
      this.draw();
    };

    const tick = () => {
      if (!this.running) return;
      this.step();
      this.draw();
      this.frame += 1;
      if (this.frame > 900) {
        stop();
        return;
      }
      requestAnimationFrame(tick);
    };
    this.frame = 0;
    requestAnimationFrame(tick);
  }

  step() {
    const nodes = this.nodes;
    const count = nodes.length;
    if (!count) return;

    if (count <= 400) {
      for (let a = 0; a < count; a += 1) {
        for (let b = a + 1; b < count; b += 1) {
          const one = nodes[a];
          const two = nodes[b];
          let dx = two.x - one.x;
          let dy = two.y - one.y;
          let distanceSquared = dx * dx + dy * dy;
          if (distanceSquared < 1) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            distanceSquared = 1;
          }
          const distance = Math.sqrt(distanceSquared);
          const force = REPULSION / distanceSquared;
          const fx = (dx / distance) * force;
          const fy = (dy / distance) * force;
          one.vx -= fx;
          one.vy -= fy;
          two.vx += fx;
          two.vy += fy;
        }
      }
    }

    for (const edge of this.edges) {
      const dx = edge.b.x - edge.a.x;
      const dy = edge.b.y - edge.a.y;
      const distance = Math.hypot(dx, dy) || 1;
      const force = (distance - REST_LENGTH) * SPRING;
      const fx = (dx / distance) * force;
      const fy = (dy / distance) * force;
      edge.a.vx += fx;
      edge.a.vy += fy;
      edge.b.vx -= fx;
      edge.b.vy -= fy;
    }

    for (const node of nodes) {
      if (this.drag && this.drag.node === node) continue;
      node.vx += -node.x * GRAVITY;
      node.vy += -node.y * GRAVITY;
      node.vx *= DAMPING;
      node.vy *= DAMPING;
      node.x += node.vx;
      node.y += node.vy;
    }
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.width) return;

    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.translate(this.width / 2 + this.camera.x, this.height / 2 + this.camera.y);
    ctx.scale(this.camera.scale, this.camera.scale);

    const related = new Set();
    if (this.hover) {
      related.add(this.hover.id);
      for (const edge of this.edges) {
        if (edge.a.id === this.hover.id) related.add(edge.b.id);
        if (edge.b.id === this.hover.id) related.add(edge.a.id);
      }
    }

    ctx.lineWidth = 1 / this.camera.scale;
    for (const edge of this.edges) {
      const active = !this.hover || (related.has(edge.a.id) && related.has(edge.b.id));
      ctx.strokeStyle = this.colors.line;
      ctx.globalAlpha = active ? 0.85 : 0.2;
      ctx.beginPath();
      ctx.moveTo(edge.a.x, edge.a.y);
      ctx.lineTo(edge.b.x, edge.b.y);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    for (const node of this.nodes) {
      const radius = this.radiusOf(node);
      const active = !this.hover || related.has(node.id);
      ctx.globalAlpha = active ? 1 : 0.28;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = node.isSkill ? this.colors.faint : this.colors.accent;
      ctx.fill();
      if (this.hover && this.hover.id === node.id) {
        ctx.lineWidth = 1.5 / this.camera.scale;
        ctx.strokeStyle = this.colors.ink;
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    ctx.font = `${12 / this.camera.scale}px -apple-system, system-ui, sans-serif`;
    ctx.fillStyle = this.colors.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const node of this.nodes) {
      const show = (this.hover && related.has(node.id)) || node.degree >= 4;
      if (!show) continue;
      ctx.globalAlpha = this.hover && related.has(node.id) ? 1 : 0.6;
      ctx.fillText(node.title.slice(0, 42), node.x + this.radiusOf(node) + 5, node.y);
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }
}
