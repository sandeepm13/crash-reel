"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

/** A small waveform drawn as a thin glowing line on one face of the box. */
function Waveform() {
  const geometry = useMemo(() => {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 60; i++) {
      const x = -0.85 + (i / 60) * 1.7;
      const y = Math.sin(i * 0.55) * 0.12 * Math.sin(i * 0.11 + 1);
      points.push(new THREE.Vector3(x, y, 0.556));
    }
    return new THREE.BufferGeometry().setFromPoints(points);
  }, []);
  const material = useMemo(() => new THREE.LineBasicMaterial({ color: "#ffd2b0" }), []);
  return <primitive object={new THREE.Line(geometry, material)} />;
}

function Box() {
  const group = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.25;
  });
  return (
    <group ref={group} rotation={[0.35, 0.6, 0]}>
      <mesh>
        <boxGeometry args={[2, 1.1, 1.1]} />
        <meshStandardMaterial color="#ff6a1a" roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh position={[0, 0, 0.552]}>
        <planeGeometry args={[1.9, 0.5]} />
        <meshBasicMaterial color="#1b0d05" />
      </mesh>
      <Waveform />
    </group>
  );
}

/** The 3D hero scene. Loaded lazily, desktop and no reduced motion only. */
export default function BlackBox3D({ paused }: { paused: boolean }) {
  return (
    <Canvas
      frameloop={paused ? "never" : "always"}
      dpr={[1, 1.5]}
      camera={{ position: [0, 0.4, 4.2], fov: 38 }}
      gl={{ antialias: true, powerPreference: "low-power" }}
      aria-hidden
    >
      <ambientLight intensity={0.7} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} />
      <pointLight position={[-4, -1, 2]} intensity={12} color="#ff6a1a" />
      <Box />
    </Canvas>
  );
}
