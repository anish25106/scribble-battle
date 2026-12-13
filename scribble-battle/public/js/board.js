/**
 * DrawingBoard - the HTML5 canvas used for drawing.
 *
 * The canvas has a fixed logical size of 800x600 so every player sees the same picture,
 * whatever their screen size (CSS scales it). Mouse positions are converted to this logical
 * space before they are drawn or sent to the server.
 *
 * A drawing is stored as a list of "strokes": { type:'stroke', tool, color, size, points:[[x,y],...] }
 * or { type:'clear' }. Undo/redo/clear are done on the server and the stroke list is re-sent to
 * everybody ('draw:sync'), which redraws the whole canvas from the list.
 */
export class DrawingBoard {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = 800;
    this.H = 600;
    canvas.width = this.W;
    canvas.height = this.H;

    this.handlers = handlers; // { onStart, onMove, onEnd }
    this.enabled = false;     // only the current drawer may draw
    this.tool = 'pencil';
    this.color = '#111111';
    this.size = 6;

    this.strokes = [];        // everything drawn this turn
    this.current = null;      // stroke being drawn by this player
    this.remote = null;       // stroke being drawn by the other player (received over the network)
    this.pending = [];        // points waiting to be sent (batched to save bandwidth)

    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.reset();
    this.bindEvents();
    // Send queued points ~25 times per second.
    setInterval(() => this.flush(), 40);
  }

  /* ----------------------------- public API ----------------------------- */
  setEnabled(on) {
    this.enabled = on;
    this.canvas.classList.toggle('can-draw', on);
    if (!on) this.finishStroke();
  }

  reset() {
    this.strokes = [];
    this.current = null;
    this.remote = null;
    this.pending = [];
    this.fillWhite();
  }

  /** Real width used for each tool: brush is thicker, eraser is thickest. */
  effectiveSize() {
    if (this.tool === 'brush') return Math.round(this.size * 2);
    if (this.tool === 'eraser') return Math.round(this.size * 3);
    return this.size;
  }

  /** Replace the whole drawing (used for undo/redo/clear and for late updates). */
  sync(strokes) {
    this.strokes = strokes || [];
    this.current = null;
    this.remote = null;
    this.redraw();
  }

  remoteStart(d) {
    this.remote = { type: 'stroke', tool: d.tool, color: d.color, size: d.size, points: [[d.x, d.y]] };
    this.strokes.push(this.remote);
    this.dot(this.remote);
  }

  remoteMove(points) {
    if (!this.remote) return;
    for (const p of points) {
      const prev = this.remote.points[this.remote.points.length - 1];
      this.remote.points.push(p);
      this.segment(this.remote, prev, p);
    }
  }

  /* ------------------------------ rendering ------------------------------ */
  fillWhite() {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, this.W, this.H);
  }

  redraw() {
    this.fillWhite();
    for (const s of this.strokes) {
      if (s.type === 'clear') this.fillWhite();
      else this.drawFull(s);
    }
  }

  drawFull(s) {
    if (s.points.length === 1) return this.dot(s);
    const ctx = this.ctx;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.beginPath();
    ctx.moveTo(s.points[0][0], s.points[0][1]);
    for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i][0], s.points[i][1]);
    ctx.stroke();
  }

  dot(s) {
    const ctx = this.ctx;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(s.points[0][0], s.points[0][1], s.size / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  segment(s, a, b) {
    const ctx = this.ctx;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  /* ----------------------------- user input ----------------------------- */
  /** Convert a pointer event to logical canvas coordinates. */
  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [
      Math.round(((e.clientX - r.left) * this.W) / r.width),
      Math.round(((e.clientY - r.top) * this.H) / r.height),
    ];
  }

  bindEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.button > 0) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const [x, y] = this.pos(e);
      this.current = {
        type: 'stroke',
        tool: this.tool,
        color: this.tool === 'eraser' ? '#ffffff' : this.color,
        size: this.effectiveSize(),
        points: [[x, y]],
      };
      this.strokes.push(this.current);
      this.dot(this.current);
      this.handlers.onStart({ tool: this.current.tool, color: this.current.color, size: this.current.size, x, y });
    });

    c.addEventListener('pointermove', (e) => {
      if (!this.current) return;
      const p = this.pos(e);
      const prev = this.current.points[this.current.points.length - 1];
      if (Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]) < 2) return; // ignore tiny jitter
      this.current.points.push(p);
      this.segment(this.current, prev, p);
      this.pending.push(p);
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => c.addEventListener(ev, () => this.finishStroke()));
  }

  flush() {
    while (this.pending.length) {
      this.handlers.onMove(this.pending.splice(0, 100));
    }
  }

  finishStroke() {
    if (!this.current) return;
    this.flush();
    this.current = null;
    this.handlers.onEnd();
  }
}
