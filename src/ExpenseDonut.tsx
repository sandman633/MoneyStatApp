import { useRef, useState, type PointerEventHandler } from "react";

type Direction = -1 | 1;
// The previous month sits on the left. Dragging right brings it into view.
function monthStep(dragDirection: Direction): Direction {
  return dragDirection === 1 ? -1 : 1;
}

type Face = { label: string; amount: string; gradient: string; count: number };
type Props = {
  current: Face;
  preview?: (direction: Direction) => Face;
  onShift: (direction: Direction) => void;
  onHover: PointerEventHandler<HTMLDivElement>;
  onLeave: () => void;
};

function DonutFace({ face }: { face: Face }) {
  return (
    <div className="donut-face" style={{ background: face.gradient ? `conic-gradient(${face.gradient})` : "var(--line)" }}>
      <div className="donut-hole">
        <span>{face.label}</span>
        <strong>{face.amount}</strong>
        <small>{face.count ? `${face.count} категорий` : "Начните с первой записи"}</small>
      </div>
    </div>
  );
}

export default function ExpenseDonut({ current, preview, onShift, onHover, onLeave }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const touch = useRef<{ id: number; x: number; y: number; offset: number; reduced: boolean } | null>(null);
  const [neighbor, setNeighbor] = useState<{ side: Direction; face: Face } | null>(null);

  function release(direction?: Direction) {
    const drag = touch.current;
    touch.current = null;
    const strip = track.current;
    if (!drag || !strip) return;
    strip.style.transform = "";
    let from = drag.offset;
    if (direction) {
      // The new month becomes the center. Keep the old face at the same screen position.
      from -= direction * strip.offsetWidth;
      setNeighbor({ side: direction, face: current });
      onShift(monthStep(direction));
    }
    if (!from || drag.reduced || !strip.animate) {
      setNeighbor(null);
      return;
    }
    const slide = strip.animate(
      [{ transform: `translateX(${from}px)` }, { transform: "translateX(0)" }],
      { duration: direction ? 280 : 180, easing: "cubic-bezier(.22,.75,.22,1)" },
    );
    slide.onfinish = () => setNeighbor(null);
  }

  return (
    <div className="donut-viewport"
      onTouchStart={event => {
        if (!preview || event.touches.length !== 1) { release(); return; }
        track.current?.getAnimations().forEach(animation => animation.cancel());
        setNeighbor(null);
        const finger = event.touches[0];
        touch.current = {
          id: finger.identifier, x: finger.clientX, y: finger.clientY, offset: 0,
          reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        };
      }}
      onTouchMove={event => {
        const drag = touch.current;
        const strip = track.current;
        if (!drag || !strip || !preview || drag.reduced) return;
        const finger = event.touches[0];
        if (event.touches.length !== 1 || finger.identifier !== drag.id) { release(); return; }
        const dx = finger.clientX - drag.x, dy = finger.clientY - drag.y;
        if (!drag.offset && Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.5) { release(); return; }
        const direction = dx > 0 ? 1 : -1;
        // Only calculate the adjacent month when the finger first moves toward it.
        if (Math.sign(drag.offset) !== direction) {
          const step = monthStep(direction);
          setNeighbor({ side: step, face: preview(step) });
        }
        drag.offset = Math.sign(dx) * Math.min(Math.abs(dx), strip.offsetWidth);
        strip.style.transform = `translateX(${drag.offset}px)`;
      }}
      onTouchCancel={() => release()}
      onTouchEnd={event => {
        const drag = touch.current;
        const finger = Array.from(event.changedTouches).find(item => item.identifier === drag?.id);
        if (!drag || !finger || !preview || event.touches.length) { release(); return; }
        const dx = finger.clientX - drag.x, dy = finger.clientY - drag.y;
        if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) { release(); return; }
        release(dx > 0 ? 1 : -1);
      }}
    >
      <div className="donut-track" ref={track}>
        <div className="donut" onPointerLeave={onLeave} onPointerMove={onHover}>
          <DonutFace face={current} />
        </div>
        {neighbor && (
          <div className="donut-neighbor" aria-hidden="true" style={{ left: `${neighbor.side * 100}%` }}>
            <DonutFace face={neighbor.face} />
          </div>
        )}
      </div>
    </div>
  );
}
