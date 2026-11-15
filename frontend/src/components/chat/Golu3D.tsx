"use client";

import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import Mascot from "@/components/chat/Mascot";
import { useVoiceState, voiceAmplitude, type VoicePhase } from "@/lib/voice/store";

/**
 * Golu3D — THE FLOATING 3D MASCOT (overhaul mandate #1):
 * "Replace the flat 'Golu card' UI with a floating 3D Golu mascot that
 *  obeys real-world spatial logic and perspective. If viewed from a
 *  top-down camera angle, the rendering must accurately display the top of
 *  Golu's head and body with realistic depth — rather than a flat billboard."
 *
 * So Golu is now REAL GEOMETRY — an icosphere displaced every frame by the
 * same living harmonic field the old flat blob used, in true 3D:
 *   - The camera is a real rig in space. The phone's own tilt (device
 *     orientation, permission asked once inside the voice tap) lifts the
 *     camera up and over; tilt the phone top-down and you look down on
 *     Golu — the top of his head and body foreshorten exactly like a real
 *     object. The desktop pointer parallaxes the same rig.
 *   - He floats in zero gravity (the v3 identity: no face, no feet, no
 *     shadow — a living droplet of ink), with his two satellite droplets
 *     now orbiting him in 3D.
 *   - Moods shape the field, not anatomy: listening = expanding 3D halos;
 *     hearing = brighter, wider halos driven by your voice; thinking =
 *     shrink + climbing thought dots; talking = voice-driven ripples
 *     across the surface (real amplitude from the DSP character chain).
 *   - Session start: he is taken from ABOVE and dropped to below, slightly
 *     enlarged (the floating-voice entrance), then hovers above composer.
 *   - One WebGL canvas lives for the page's lifetime (no context churn);
 *     only its CSS size breathes between resting and live.
 */

const GOLO3D_CSS = `
  @keyframes sd-golu3d-drop {
    0%   { transform: translateY(-32vh) scale(0.92); opacity: 0; }
    22%  { opacity: 1; }
    78%  { transform: translateY(4px) scale(1.05); opacity: 1; }
    100% { transform: translateY(0) scale(1); opacity: 1; }
  }
  @keyframes sd-golu3d-fade-in {
    from { opacity: 0; transform: translateY(-6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .sd-golu3d-drop { animation: sd-golu3d-drop 760ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  .sd-golu3d-wake { animation: sd-golu3d-fade-in 300ms ease-out both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-golu3d-drop { animation: sd-golu3d-fade-in 220ms ease-out both; }
  }
`;

/* The device orientation + pointer, shared into the 3D scene. */
const rigInput = {
  hasOrientation: false,
  beta: 0,
  gamma: 0,
  px: 0,
  py: 0,
};

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function onOrientation(e: DeviceOrientationEvent) {
  if (e.beta == null && e.gamma == null) return;
  rigInput.hasOrientation = true;
  rigInput.beta = e.beta ?? 0;
  rigInput.gamma = e.gamma ?? 0;
}

/** One-time iOS gesture-gated permission — called inside the voice tap. */
export async function requestTiltPermission(): Promise<void> {
  try {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    if (DOE && typeof DOE.requestPermission === "function") {
      const res = await DOE.requestPermission();
      if (res === "granted") window.addEventListener("deviceorientation", onOrientation);
    } else if ("DeviceOrientationEvent" in window) {
      window.addEventListener("deviceorientation", onOrientation);
    }
  } catch {
    /* no tilt — pointer parallax still carries the perspective */
  }
}

// ---------------------------------------------------------------------------
// THE BLOB — real geometry, displaced every frame by the harmonic field
// ---------------------------------------------------------------------------

const FIELD: Record<VoicePhase, { energy: number; speed: number }> = {
  off: { energy: 0.9, speed: 0.9 },
  starting: { energy: 1.1, speed: 1.2 },
  listening: { energy: 1.3, speed: 1.18 },
  hearing: { energy: 1.5, speed: 1.35 },
  thinking: { energy: 0.5, speed: 0.55 },
  talking: { energy: 0.85, speed: 1 },
};

function GoluBlob({ phase }: { phase: VoicePhase }) {
  const meshRef = useRef<THREE.Mesh>(null!);
  const smoothAmp = useRef(0);
  const frame = useRef(0);

  const geometry = useMemo(() => new THREE.IcosahedronGeometry(1, 20), []);
  const pre = useMemo(() => {
    const pos = geometry.attributes.position.array as Float32Array;
    const dirs = new Float32Array(pos.length);
    const theta = new Float32Array(pos.length / 3); // azimuth
    const phi = new Float32Array(pos.length / 3); // polar
    for (let i = 0, v = 0; i < pos.length; i += 3, v++) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const len = Math.sqrt(x * x + y * y + z * z) || 1;
      dirs[i] = x / len;
      dirs[i + 1] = y / len;
      dirs[i + 2] = z / len;
      theta[v] = Math.atan2(z, x);
      phi[v] = Math.acos(clamp(y / len, -1, 1));
    }
    return { dirs, theta, phi, count: pos.length / 3 };
  }, [geometry]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((st) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const pos = geometry.attributes.position.array as Float32Array;
    const t = st.clock.elapsedTime;
    const { energy, speed } = FIELD[phase] || FIELD.off;
    const tt = t * speed;

    const raw = phase === "talking" ? voiceAmplitude.current : 0;
    const amp = clamp(raw, 0, 1);
    smoothAmp.current += (amp - smoothAmp.current) * 0.3;
    const talk = smoothAmp.current;

    const { dirs, theta, phi, count } = pre;
    for (let v = 0, i = 0; v < count; v++, i += 3) {
      const th = theta[v];
      const ph = phi[v];
      const wobble =
        0.055 * Math.sin(2 * th + tt * 0.62) +
        0.045 * Math.sin(3 * th - tt * 0.47 + 1.7) +
        0.03 * Math.sin(5 * th + tt * 0.83 + 4.1) +
        0.026 * Math.sin(4 * ph + tt * 0.51 + 2.2);
      const ripple =
        talk *
        (0.13 * Math.sin(6 * th + t * 11.5) + 0.085 * Math.sin(9 * ph - t * 14.7));
      const r = 1 + energy * wobble + ripple + talk * 0.05;
      pos[i] = dirs[i] * r;
      pos[i + 1] = dirs[i + 1] * r;
      pos[i + 2] = dirs[i + 2] * r;
    }
    geometry.attributes.position.needsUpdate = true;
    frame.current += 1;
    if (frame.current % 2 === 0) geometry.computeVertexNormals();

    // The zero-gravity hover — the whole body breathes in 3D.
    const bob = phase === "thinking" ? 0.045 : 0.09;
    mesh.position.y = Math.sin(t * 1.25) * bob;
    mesh.rotation.y = Math.sin(t * 0.32) * 0.14;
    const scale =
      (phase === "thinking" ? 0.9 : phase === "hearing" ? 1.04 : 1) +
      talk * 0.05;
    mesh.scale.setScalar(scale);
  });

  return (
    <mesh ref={meshRef} geometry={geometry}>
      <meshStandardMaterial color="#232327" roughness={0.3} metalness={0.08} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// THE COMPANY — satellites, halos, thought dots (all real 3D citizens)
// ---------------------------------------------------------------------------

function Company({ phase }: { phase: VoicePhase }) {
  const satA = useRef<THREE.Mesh>(null!);
  const satB = useRef<THREE.Mesh>(null!);
  const ringA = useRef<THREE.Mesh>(null!);
  const ringB = useRef<THREE.Mesh>(null!);
  const dot1 = useRef<THREE.Mesh>(null!);
  const dot2 = useRef<THREE.Mesh>(null!);
  const dot3 = useRef<THREE.Mesh>(null!);
  const { camera } = useThree();

  useFrame((st) => {
    const t = st.clock.elapsedTime;
    const listening = phase === "listening" || phase === "hearing";
    const hearing = phase === "hearing";

    // Satellites — weightless company on tilted 3D orbits.
    if (satA.current) {
      satA.current.position.set(
        Math.cos(t * 0.7) * 1.42,
        Math.sin(t * 0.9) * 0.5 + 0.25,
        Math.sin(t * 0.7) * 1.42
      );
    }
    if (satB.current) {
      satB.current.position.set(
        Math.cos(t * 0.5 + 2.4) * 1.6,
        Math.sin(t * 0.62 + 1.2) * 0.62 - 0.3,
        Math.sin(t * 0.5 + 2.4) * 1.6
      );
    }

    // Listening halos — expanding rings that always face the camera.
    for (const [ref, off] of [
      [ringA, 0],
      [ringB, 0.5],
    ] as const) {
      const ring = ref.current;
      if (!ring) continue;
      ring.visible = listening;
      if (listening) {
        const cycle = (((t * 0.55 + off) % 1) + 1) % 1;
        const s = 1.15 + cycle * 0.55;
        ring.scale.setScalar(hearing ? s * 1.06 : s);
        const m = ring.material as THREE.MeshBasicMaterial;
        m.opacity = 0.42 * (1 - cycle) * (hearing ? 1.35 : 1);
        ring.quaternion.copy(camera.quaternion);
      }
    }

    // Thought dots — a little spiral climbing out of the head.
    const thinking = phase === "thinking";
    for (const [ref, i] of [
      [dot1, 0],
      [dot2, 1],
      [dot3, 2],
    ] as const) {
      const dot = ref.current;
      if (!dot) continue;
      dot.visible = thinking;
      if (thinking) {
        const p = (((t * 0.35 + i * 0.33) % 1) + 1) % 1;
        dot.position.set(
          0.55 + p * 0.85,
          0.5 + p * 0.9,
          Math.sin(i * 2.1 + t * 0.8) * 0.22
        );
        dot.scale.setScalar(0.5 + p * 0.9 + Math.sin(t * 3 + i) * 0.12);
        const m = dot.material as THREE.MeshBasicMaterial;
        m.opacity = 0.85 - p * 0.55;
      }
    }
  });

  return (
    <>
      <mesh ref={satA}>
        <sphereGeometry args={[0.05, 20, 20]} />
        <meshStandardMaterial color="#8a8a93" roughness={0.5} transparent opacity={0.75} />
      </mesh>
      <mesh ref={satB}>
        <sphereGeometry args={[0.038, 20, 20]} />
        <meshStandardMaterial color="#b3b3ba" roughness={0.5} transparent opacity={0.6} />
      </mesh>
      <mesh ref={ringA} visible={false}>
        <ringGeometry args={[1.28, 1.315, 64]} />
        <meshBasicMaterial color="#a1a1aa" transparent opacity={0.3} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={ringB} visible={false}>
        <ringGeometry args={[1.28, 1.302, 64]} />
        <meshBasicMaterial color="#d4d4d8" transparent opacity={0.25} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={dot1} visible={false}>
        <sphereGeometry args={[0.045, 12, 12]} />
        <meshBasicMaterial color="#a1a1aa" transparent />
      </mesh>
      <mesh ref={dot2} visible={false}>
        <sphereGeometry args={[0.058, 12, 12]} />
        <meshBasicMaterial color="#a1a1aa" transparent />
      </mesh>
      <mesh ref={dot3} visible={false}>
        <sphereGeometry args={[0.072, 12, 12]} />
        <meshBasicMaterial color="#d4d4d8" transparent />
      </mesh>
    </>
  );
}

// ---------------------------------------------------------------------------
// THE CAMERA RIG — real perspective: tilt the phone, meet Golu's head
// ---------------------------------------------------------------------------

function Rig() {
  const { camera } = useThree();
  const spherical = useRef(new THREE.Spherical(3.15, Math.PI / 2 - 0.16, 0));
  const lookTarget = useRef(new THREE.Vector3(0, 0.06, 0));
  const offset = useRef(new THREE.Vector3());

  useFrame(() => {
    const s = spherical.current;
    // Pointer parallax (desktop) — gentle orbit either way.
    let azimuth = rigInput.px * 0.24;
    let elevation = 0.16 + rigInput.py * 0.12;

    // Device tilt — THE spatial contract: bring the phone toward flat /
    // top-down and the camera rises above Golu; you then see the top of
    // his head and body with true foreshortening (real geometry, not a
    // billboard).
    if (rigInput.hasOrientation) {
      const beta = clamp(rigInput.beta, 0, 110);
      elevation += ((beta - 45) / 65) * 0.85; // upright → low, flat → overhead
      azimuth += clamp(rigInput.gamma, -60, 60) * 0.0075;
    }

    const goalElev = Math.PI / 2 - clamp(elevation, -0.42, 1.32);
    const goalAz = clamp(azimuth, -0.55, 0.55);
    s.phi += (goalElev - s.phi) * 0.06;
    s.theta += (goalAz - s.theta) * 0.06;

    camera.position.setFromSpherical(s).add(offset.current.set(0, 0.06, 0));
    camera.lookAt(lookTarget.current);
  });
  return null;
}

// ---------------------------------------------------------------------------
// THE WRAPPER — presence, entrance, whispers
// ---------------------------------------------------------------------------

function WakeFallback({ size }: { size: number }) {
  return (
    <div className="flex items-center justify-center" style={{ width: size, height: size }}>
      <Mascot state="idle" size={Math.round(size * 0.8)} label="Golu" />
    </div>
  );
}

/** WebGL hiccups must never take the voice down — a quiet 2D fallback. */
class SafeCanvas extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const PHASE_LINE: Record<VoicePhase, string> = {
  off: "",
  starting: "Waking Golu…",
  listening: "Golu is listening — just talk",
  hearing: "…",
  thinking: "Thinking…",
  talking: "Golu is speaking — barge in any time",
};

function Scene({ phase }: { phase: VoicePhase }) {
  return (
    <>
      <Rig />
      <ambientLight intensity={0.85} />
      <directionalLight position={[2.4, 3.2, 3.6]} intensity={1.5} />
      <directionalLight position={[-3, 1.6, -2.4]} intensity={0.5} color="#e8e8ef" />
      <pointLight position={[0, -2.2, 1.4]} intensity={0.35} color="#f4f4f5" />
      <GoluBlob phase={phase} />
      <Company phase={phase} />
    </>
  );
}

export default function Golu3D({
  onWake,
}: {
  /** Tapping the resting Golu opens the hands-free session. */
  onWake: () => void;
}) {
  const { phase, heard, error, notedSeq } = useVoiceState();
  const active = phase !== "off";
  const [mounted, setMounted] = useState(false);
  const [entrance, setEntrance] = useState(false);
  const [noted, setNoted] = useState(false);

  useEffect(() => setMounted(true), []);

  // THE ENTRANCE — taken from above, dropped to below, slightly enlarged.
  useEffect(() => {
    if (active) setEntrance(true);
  }, [active]);

  // THE NOTED WHISPER — a 1.6s non-interactive pill every time the silent
  // extractor quietly grows the document state. Zero-UI: no card, no
  // modal, no click — it appears and leaves on its own.
  useEffect(() => {
    if (!notedSeq) return;
    setNoted(true);
    const id = window.setTimeout(() => setNoted(false), 1600);
    return () => window.clearTimeout(id);
  }, [notedSeq]);

  const size = active ? 176 : 108;

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center ${
        active ? "bottom-[calc(100%+4px)]" : "bottom-[calc(100%-4px)]"
      }`}
      aria-live="polite"
    >
      <style>{GOLO3D_CSS}</style>

      {/* THE FLOATING ORB — one canvas for life; only the CSS size
          breathes between resting and live. */}
      <div
        className={`${entrance ? "sd-golu3d-drop" : ""} relative`}
        style={{
          width: size,
          height: size,
          transition:
            "width 560ms cubic-bezier(0.22,1,0.36,1), height 560ms cubic-bezier(0.22,1,0.36,1)",
        }}
        onAnimationEnd={() => setEntrance(false)}
      >
        {mounted && (
          <SafeCanvas fallback={<WakeFallback size={size} />}>
            <Canvas
              dpr={[1, 1.75]}
              camera={{ fov: 38, position: [0, 0.55, 3.15] }}
              gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
              style={{ background: "transparent" }}
            >
              <Scene phase={phase} />
            </Canvas>
          </SafeCanvas>
        )}

        {/* The resting Golu is the wake button — the always-there door to
            hands-free. While live he is pure presence (no accidental
            pokes; the composer's voice mark ends the session). */}
        {!active && (
          <button
            type="button"
            onClick={onWake}
            className="pointer-events-auto absolute inset-0 rounded-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            title="Speak hands-free — Golu listens and talks back"
            aria-label="Speak hands-free with Golu"
          />
        )}
      </div>

      {/* THE ONE QUIET LINE — phase, then the teacher's words as heard. */}
      {active && !error && (
        <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-zinc-500 leading-tight max-w-[86vw] sm:max-w-sm">
          {heard && (phase === "hearing" || phase === "thinking" || phase === "talking")
            ? heard.length > 72
              ? `${heard.slice(0, 72)}…`
              : heard
            : PHASE_LINE[phase]}
        </p>
      )}

      {error && (
        <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-red-600 leading-tight max-w-[86vw] sm:max-w-sm">
          {error}
        </p>
      )}

      {/* THE NOTED WHISPER — the invisible auto-fill's only trace. */}
      {noted && (
        <span className="mt-1 px-2.5 py-1 rounded-full bg-zinc-900/85 text-white text-[10.5px] font-bold shadow-sm sd-golu3d-wake">
          Noted quietly
        </span>
      )}
    </div>
  );
}
