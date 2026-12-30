import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { BookEntry } from '../../types/book';
import { getCachedCoverImage, preloadCoverImage } from '../../three/coverImageCache';
import type { OpenBookPreview } from '../bookPreviewSource';
type Body = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    a: number;
    va: number;
    w: number;
    h: number;
    radius: number;
    inv: number;
    invI: number;
    img: HTMLImageElement | null;
    book: BookEntry;
    delay: number;
};
// A pile of books with rigid-body physics: they fall when the footer comes into view, and can be
// grabbed and thrown, flicked with a quick sweep, popped with a tap, or opened with a double-click.
export default function FallingBooks({ books, paused, frozen, onOpen }: {
    books: readonly BookEntry[];
    paused: boolean;
    frozen?: boolean;
    onOpen?: OpenBookPreview;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [replay, setReplay] = useState(0);
    const [started, setStarted] = useState(false);
    const tip = useRef<HTMLSpanElement>(null);
    const syncFrames = useRef<() => void>(() => {});
    const active = useRef(true), visible = useRef(false), shake = useRef(0), open = useRef(onOpen);
    useEffect(() => { open.current = onOpen; }, [onOpen]);
    useEffect(() => {
        active.current = !paused && !frozen;
        syncFrames.current();
    }, [paused, frozen]);
    useEffect(() => {
        const element = canvas.current;
        if (!element) return;
        let hasStarted = false;
        let wasOut = false;
        const observer = new IntersectionObserver(([entry]) => {
            visible.current = entry.isIntersecting;
            if (entry.isIntersecting) {
                if (!hasStarted) {
                    hasStarted = true;
                    setStarted(true);
                } else if (wasOut) {
                    wasOut = false;
                    setReplay((n) => n + 1);
                }
            } else if (hasStarted) {
                wasOut = true;
            }
            syncFrames.current();
        }, { rootMargin: '60px 0px', threshold: 0.01 });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    useEffect(() => {
        if (!started || books.length === 0)
            return;
        const seenTitles = new Set<string>();
        const pileBooks = books.filter((book) => {
            const title = book.title.normalize('NFKC').trim().toLowerCase();
            if (seenTitles.has(title)) return false;
            seenTitles.add(title);
            return true;
        });
        const c = canvas.current;
        const ctx = c?.getContext('2d');
        if (!c || !ctx)
            return;
        const context = ctx;
        let raf = 0, alive = true, last = 0, acc = 0, frame = 0, quiet = 0, bodies: Body[] = [], hover: Body | null = null;
        let redraw = false;
        let hiddenBody: Body | null = null;
        let drag: {
            b: Body;
            ox: number;
            oy: number;
            px: number;
            py: number;
            vx: number;
            vy: number;
            t: number;
            moved: number;
            downAt: number;
        } | null = null;
        let lastTap = { t: 0, b: null as Body | null, x: 0, y: 0 };
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        let W = 0, H = 0;
        const measure = () => {
            const rect = c.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, rect.width < 600 ? 1.5 : 2);
            if (rect.width === W && rect.height === H && c.width === Math.round(W * dpr))
                return false;
            W = rect.width;
            H = rect.height;
            c.width = Math.round(W * dpr);
            c.height = Math.round(H * dpr);
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            return W > 0 && H > 0;
        };
        const make = () => {
            const stationary = reduce || !active.current;
            const compact = W < 600;
            const limit = compact ? 10 : 24;
            bodies = pileBooks.slice(0, limit).map((book, i) => {
                const w = (compact ? 52 : 70) + (i % 4) * (compact ? 7 : 10);
                const h = w * 1.48;
                const mass = w * h / 9000;
                const booksPerRow = Math.max(1, Math.floor(W / (w + 8)));
                return {
                    x: w / 2 + ((i * 137.5) % Math.max(1, W - w)),
                    y: stationary
                        ? H - h / 2 - Math.floor(i / booksPerRow) * h * .6
                        : 8 - h / 2 - (i % 4) * 65 - Math.floor(i / 4) * 40,
                    vx: Math.sin(i * 4) * 2.2,
                    vy: stationary ? 0 : 3,
                    a: Math.sin(i * 11) * .7,
                    va: Math.sin(i * 3) * .03,
                    w,
                    h,
                    radius: Math.hypot(w, h) / 2,
                    inv: 1 / mass,
                    invI: 12 / (mass * (w * w + h * h)),
                    img: getCachedCoverImage(book),
                    book,
                    delay: stationary ? 0 : i * 2,
                };
            });
            frame = 0;
            quiet = 0;
        };
        const corners = (b: Body) => { const cs = Math.cos(b.a), sn = Math.sin(b.a), hw = b.w / 2, hh = b.h / 2; return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: b.x + x * cs - y * sn, y: b.y + x * sn + y * cs })); };
        const extent = (b: Body) => ({ x: Math.abs(Math.cos(b.a)) * b.w / 2 + Math.abs(Math.sin(b.a)) * b.h / 2, y: Math.abs(Math.sin(b.a)) * b.w / 2 + Math.abs(Math.cos(b.a)) * b.h / 2 });
        const impulse = (b: Body, jx: number, jy: number, rx: number, ry: number) => { if (drag?.b === b)
            return; b.vx += jx * b.inv; b.vy += jy * b.inv; b.va += (rx * jy - ry * jx) * b.invI; };
        function collide(a: Body, b: Body) {
            const dx = b.x - a.x, dy = b.y - a.y;
            const reach = a.radius + b.radius;
            if (dx * dx + dy * dy > reach * reach) return;
            const axes = [{ x: Math.cos(a.a), y: Math.sin(a.a) }, { x: -Math.sin(a.a), y: Math.cos(a.a) }, { x: Math.cos(b.a), y: Math.sin(b.a) }, { x: -Math.sin(b.a), y: Math.cos(b.a) }];
            let overlap = Infinity, n = axes[0];
            for (const ax of axes) {
                const r = (q: Body) => Math.abs(ax.x * Math.cos(q.a) + ax.y * Math.sin(q.a)) * q.w / 2 + Math.abs(-ax.x * Math.sin(q.a) + ax.y * Math.cos(q.a)) * q.h / 2;
                const d = dx * ax.x + dy * ax.y;
                const o = r(a) + r(b) - Math.abs(d);
                if (o <= 0)
                    return;
                if (o < overlap) {
                    overlap = o;
                    n = { x: ax.x * Math.sign(d || 1), y: ax.y * Math.sign(d || 1) };
                }
            }
            // Contact point: the deepest corner of either box inside the other, approximated by the mid point of the closest corners.
            const ca = corners(a), cb = corners(b);
            let best = ca[0], bd = -Infinity;
            for (const p of ca) {
                const d = (p.x - b.x) * -n.x + (p.y - b.y) * -n.y;
                if (d > bd) {
                    bd = d;
                    best = p;
                }
            }
            for (const p of cb) {
                const d = (p.x - a.x) * n.x + (p.y - a.y) * n.y;
                if (d > bd) {
                    bd = d;
                    best = p;
                }
            }
            const ia = drag?.b === a ? 0 : a.inv, ib = drag?.b === b ? 0 : b.inv, sum = ia + ib;
            if (!sum)
                return;
            a.x -= n.x * overlap * ia / sum;
            a.y -= n.y * overlap * ia / sum;
            b.x += n.x * overlap * ib / sum;
            b.y += n.y * overlap * ib / sum;
            const rax = best.x - a.x, ray = best.y - a.y, rbx = best.x - b.x, rby = best.y - b.y;
            const va = { x: a.vx - a.va * ray, y: a.vy + a.va * rax }, vb = { x: b.vx - b.va * rby, y: b.vy + b.va * rbx };
            const rel = (vb.x - va.x) * n.x + (vb.y - va.y) * n.y;
            if (rel > 0)
                return;
            const ran = rax * n.y - ray * n.x, rbn = rbx * n.y - rby * n.x;
            const k = sum + (drag?.b === a ? 0 : ran * ran * a.invI) + (drag?.b === b ? 0 : rbn * rbn * b.invI);
            const j = -(1.25) * rel / k;
            impulse(a, -n.x * j, -n.y * j, rax, ray);
            impulse(b, n.x * j, n.y * j, rbx, rby);
            const tx = -n.y, ty = n.x, relT = (vb.x - va.x) * tx + (vb.y - va.y) * ty;
            const jt = Math.max(-j * .45, Math.min(j * .45, -relT / k));
            impulse(a, -tx * jt, -ty * jt, rax, ray);
            impulse(b, tx * jt, ty * jt, rbx, rby);
        }
        function step() {
            frame++;
            let energy = 0;
            for (const b of bodies) {
                if (frame < b.delay || b === drag?.b)
                    continue;
                b.vy += .42;
                b.x += b.vx;
                b.y += b.vy;
                b.a += b.va;
                b.vx *= .996;
                b.vy *= .998;
                b.va *= .985;
                const e = extent(b);
                if (b.y + e.y > H) {
                    b.y = H - e.y;
                    const low = corners(b).reduce((m, p) => p.y > m.y ? p : m);
                    const rx = low.x - b.x;
                    if (b.vy > 0)
                        b.vy = -b.vy * .22;
                    b.vx *= .86;
                    b.va += rx * .00018 * Math.abs(b.vy + 1);
                    const flat = Math.round(b.a / (Math.PI / 2)) * (Math.PI / 2);
                    b.va += (flat - b.a) * .012;
                    b.va *= .86;
                }
                if (b.x - e.x < 0) {
                    b.x = e.x;
                    b.vx = Math.abs(b.vx) * .5;
                    b.va *= .8;
                }
                if (b.x + e.x > W) {
                    b.x = W - e.x;
                    b.vx = -Math.abs(b.vx) * .5;
                    b.va *= .8;
                }
                if (b.y - e.y < -H * 2)
                    b.y = -H * 2 + e.y;
                energy += b.vx * b.vx + b.vy * b.vy + b.va * b.va * 400;
            }
            for (let it = 0; it < 3; it++)
                for (let i = 0; i < bodies.length; i++)
                    for (let j = i + 1; j < bodies.length; j++) {
                        if (frame >= bodies[i].delay && frame >= bodies[j].delay)
                            collide(bodies[i], bodies[j]);
                    }
            quiet = energy < bodies.length * .06 && frame > bodies.length * 4 + 60 ? quiet + 1 : 0;
        }
        function draw() {
            context.clearRect(0, 0, W, H);
            for (const b of bodies) {
                if (b === hiddenBody || (frame < b.delay && !reduce))
                    continue;
                const lift = b === hover || b === drag?.b;
                context.save();
                context.translate(b.x, b.y);
                context.rotate(b.a);
                if (lift)
                    context.scale(1.05, 1.05);
                context.shadowColor = 'rgba(0,0,0,.45)';
                context.shadowBlur = lift ? 26 : 12;
                context.shadowOffsetY = lift ? 12 : 5;
                context.fillStyle = '#ece6d8';
                context.fillRect(-b.w / 2 + 4, -b.h / 2 + 3, b.w, b.h);
                context.shadowColor = 'transparent';
                if (b.img?.complete && b.img.naturalWidth > 10)
                    context.drawImage(b.img, -b.w / 2, -b.h / 2, b.w, b.h);
                else {
                    context.fillStyle = b.book.accentColor;
                    context.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
                    context.fillStyle = '#fff9ed';
                    context.font = 'bold 10px Georgia, serif';
                    const words = b.book.title.split(/\s+/);
                    let line = '', row = 0;
                    for (const word of words) {
                        const next = line ? `${line} ${word}` : word;
                        if (line && context.measureText(next).width > b.w - 14) {
                            context.fillText(line, -b.w / 2 + 8, -b.h / 2 + 17 + row++ * 12, b.w - 14);
                            line = word;
                            if (row >= 5)
                                break;
                        }
                        else
                            line = next;
                    }
                    if (row < 5)
                        context.fillText(line, -b.w / 2 + 8, -b.h / 2 + 17 + row * 12, b.w - 14);
                }
                context.fillStyle = 'rgba(0,0,0,.16)';
                context.fillRect(-b.w / 2, -b.h / 2, 4, b.h);
                context.fillStyle = 'rgba(255,255,255,.12)';
                context.fillRect(-b.w / 2 + 5, -b.h / 2, 2, b.h);
                if (lift) {
                    context.strokeStyle = '#f5f3ed';
                    context.lineWidth = 2;
                    context.strokeRect(-b.w / 2 - 4, -b.h / 2 - 4, b.w + 8, b.h + 8);
                }
                context.restore();
            }
        }
        const canRender = () => alive && visible.current && active.current && !document.hidden;
        const hasWork = () => redraw || quiet < 60 || Boolean(drag) || shake.current !== 0;
        function scheduleFrame() {
            if (!canRender() || !hasWork()) {
                cancelAnimationFrame(raf);
                raf = 0;
                last = 0;
            } else if (!raf) {
                raf = requestAnimationFrame(tick);
            }
        }
        function tick(t: number) {
            raf = 0;
            if (!canRender()) {
                last = 0;
                return;
            }
            const dt = last ? (t - last) / 1000 : 0;
            last = t;
            if (shake.current) {
                shake.current = 0;
                quiet = 0;
                for (const b of bodies) {
                    b.vy -= 8 + Math.random() * 9;
                    b.vx += (Math.random() - .5) * 14;
                    b.va += (Math.random() - .5) * .25;
                }
            }
            let steps = 0;
            if (quiet < 60 || drag) {
                acc = Math.min(acc + dt, 4 / 60);
                while (acc >= 1 / 60 && steps < 4) {
                    step();
                    acc -= 1 / 60;
                    steps++;
                }
            }
            if (steps || redraw) {
                redraw = false;
                draw();
            }
            scheduleFrame();
        }
        syncFrames.current = scheduleFrame;
        document.addEventListener('visibilitychange', scheduleFrame);
        const hideTip = () => {
            if (tip.current) tip.current.hidden = true;
        };
        const point = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
        const at = (p: {
            x: number;
            y: number;
        }) => { for (let i = bodies.length - 1; i >= 0; i--) {
            const b = bodies[i];
            if (frame < b.delay && !reduce)
                continue;
            const dx = p.x - b.x, dy = p.y - b.y, cs = Math.cos(-b.a), sn = Math.sin(-b.a), lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
            if (Math.abs(lx) < b.w / 2 && Math.abs(ly) < b.h / 2)
                return b;
        } return null; };
        const openBody = (b: Body) => {
            const scale = b === hover ? 1.05 : 1;
            const measureBook = () => {
                if (!c.isConnected || !bodies.includes(b)) return null;
                const canvasRect = c.getBoundingClientRect();
                const w = b.w * scale, h = b.h * scale;
                const left = canvasRect.left + b.x - w / 2;
                const top = canvasRect.top + b.y - h / 2;
                if (left + w <= 0 || left >= innerWidth || top + h <= 0 || top >= innerHeight) return null;
                return new DOMRect(left, top, w, h);
            };
            open.current?.(b.book, {
                trigger: c,
                bounds: measureBook(),
                measure: measureBook,
                angle: b.a,
                image: b.img,
                hide: (hidden) => {
                    hiddenBody = hidden ? b : null;
                    draw();
                },
            });
        };
        const down = (e: PointerEvent) => {
            if (!active.current || e.button !== 0 || !e.isPrimary)
                return;
            const p = point(e);
            // A second tap near the first opens that book, even though the first tap bounced it away.
            if (lastTap.b && performance.now() - lastTap.t < 400 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 36) {
                openBody(lastTap.b);
                lastTap = { t: 0, b: null, x: 0, y: 0 };
                return;
            }
            const b = at(p);
            if (!b)
                return;
            c.setPointerCapture(e.pointerId);
            bodies.splice(bodies.indexOf(b), 1);
            bodies.push(b);
            drag = { b, ox: p.x - b.x, oy: p.y - b.y, px: p.x, py: p.y, vx: 0, vy: 0, t: performance.now(), moved: 0, downAt: performance.now() };
            b.vx = b.vy = 0;
            quiet = 0;
            hideTip();
            redraw = true;
            scheduleFrame();
        };
        const move = (e: PointerEvent) => {
            if (!active.current)
                return;
            const p = point(e);
            if (drag) {
                const now = performance.now(), dt = Math.max(8, now - drag.t);
                const vx = (p.x - drag.px) / dt * 16, vy = (p.y - drag.py) / dt * 16;
                drag.vx = drag.vx * .6 + vx * .4;
                drag.vy = drag.vy * .6 + vy * .4;
                drag.moved += Math.hypot(p.x - drag.px, p.y - drag.py);
                const b = drag.b;
                b.va += (drag.ox * vy - drag.oy * vx) * .00002 * 60;
                b.va *= .9;
                b.a += b.va;
                const cs = Math.cos(b.va), sn = Math.sin(b.va);
                const ox = drag.ox * cs - drag.oy * sn, oy = drag.ox * sn + drag.oy * cs;
                drag.ox = ox;
                drag.oy = oy;
                b.x = p.x - ox;
                b.y = p.y - oy;
                drag.px = p.x;
                drag.py = p.y;
                drag.t = now;
                quiet = 0;
                redraw = true;
                scheduleFrame();
                return;
            }
            const b = at(p);
            if (b !== hover) {
                hover = b;
                c.style.cursor = b ? 'grab' : 'default';
                redraw = true;
            }
            const tooltip = tip.current;
            if (tooltip) {
                tooltip.hidden = !b;
                if (b) {
                    if (tooltip.textContent !== b.book.title) tooltip.textContent = b.book.title;
                    tooltip.style.translate = `${p.x}px ${p.y}px`;
                }
            }
            // A quick sweep flicks the books it passes over.
            const speed = Math.hypot(e.movementX, e.movementY);
            if (b && speed > 14) {
                b.vx += e.movementX * .35;
                b.vy += e.movementY * .25 - 2;
                b.va += e.movementX * .002;
                quiet = 0;
            }
            scheduleFrame();
        };
        const up = (event: PointerEvent) => {
            if (!drag)
                return;
            const { b, vx, vy, moved, downAt } = drag;
            const drag0 = { x: drag.px, y: drag.py };
            drag = null;
            if (event.type === 'pointerup' && event.pointerType === 'touch' && moved < 6 && performance.now() - downAt < 300) {
                openBody(b);
                return;
            }
            if (moved < 6 && performance.now() - downAt < 300) {
                b.vy = -11 - Math.random() * 4;
                b.va = (Math.random() - .5) * .3;
                lastTap = { t: performance.now(), b, x: drag0.x, y: drag0.y };
            }
            else {
                b.vx = Math.max(-40, Math.min(40, vx));
                b.vy = Math.max(-40, Math.min(40, vy));
            }
            quiet = 0;
            redraw = true;
            scheduleFrame();
        };
        const leave = () => {
            hover = null;
            hideTip();
            redraw = true;
            scheduleFrame();
        };
        c.addEventListener('pointerdown', down);
        c.addEventListener('pointermove', move);
        c.addEventListener('pointerup', up);
        c.addEventListener('pointercancel', up);
        c.addEventListener('pointerleave', leave);
        const reset = () => {
            if (!W || !H)
                return;
            drag = null;
            hover = null;
            hideTip();
            lastTap = { t: 0, b: null, x: 0, y: 0 };
            acc = 0;
            make();
            if (reduce || !active.current) {
                for (let i = 0; i < 110; i++)
                    step();
            }
            draw();
            scheduleFrame();
            // Let the title art fall immediately, then fill in each cover in place.
            for (const body of bodies) {
                if (body.img) continue;
                void preloadCoverImage(body.book).then(image => {
                    if (!alive || !image || !bodies.includes(body)) return;
                    body.img = image;
                    redraw = true;
                    if (active.current) scheduleFrame();
                    else if (visible.current && !document.hidden) draw();
                });
            }
        };
        const resize = new ResizeObserver(() => {
            if (measure()) reset();
        });
        resize.observe(c);
        if (measure()) reset();
        return () => {
            alive = false;
            syncFrames.current = () => {};
            document.removeEventListener('visibilitychange', scheduleFrame);
            resize.disconnect();
            cancelAnimationFrame(raf);
            c.removeEventListener('pointerdown', down);
            c.removeEventListener('pointermove', move);
            c.removeEventListener('pointerup', up);
            c.removeEventListener('pointercancel', up);
            c.removeEventListener('pointerleave', leave);
        };
    }, [books, replay, started]);
    return <div className="falling-books">
  <div className="pile-controls"><button type="button" disabled={paused} className="pill-button" onClick={() => setReplay(v => v + 1)}><RotateCcw size={14}/> Let them fall again</button><button type="button" disabled={paused} className="pill-button" onClick={() => { shake.current = 1; syncFrames.current(); }}><Shuffle size={14}/> Shake the pile</button></div>
  <span className="pile-hint">GRAB · THROW · FLICK · TAP TO BOUNCE · DOUBLE-CLICK TO OPEN</span>
  <canvas ref={canvas} tabIndex={-1} aria-label="An interactive pile of book covers. Drag books to throw them; double-click or touch a book to open it." role="img"/>
  <span ref={tip} className="pile-tip" aria-hidden="true" hidden />
 </div>;
}
