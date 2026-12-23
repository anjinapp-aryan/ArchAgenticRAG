"use client";

import { useEffect, useRef, useState, type ComponentRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Vector3 } from "three";
import type { CameraPreset } from "../../visualization/types";

type OrbitControlsRef = ComponentRef<typeof OrbitControls>;

interface SceneCameraRigProps {
  architectureId: string;
  initialPreset: CameraPreset;
  targetPreset: CameraPreset;
  transitionCounter: number;
  onCameraChange: (preset: CameraPreset) => void;
}

export function SceneCameraRig({
  architectureId,
  initialPreset,
  targetPreset,
  transitionCounter,
  onCameraChange,
}: SceneCameraRigProps) {
  const controlsRef = useRef<OrbitControlsRef | null>(null);
  const { camera } = useThree();
  const desiredPosRef = useRef<Vector3 | null>(null);
  const desiredTargetRef = useRef<Vector3 | null>(null);
  const targetPresetRef = useRef<CameraPreset>(targetPreset);
  const onCameraChangeRef = useRef(onCameraChange);
  const lastTransitionRef = useRef<number>(transitionCounter);
  const appliedArchRef = useRef<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handleChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    onCameraChangeRef.current = onCameraChange;
  }, [onCameraChange]);

  useEffect(() => {
    targetPresetRef.current = targetPreset;
  }, [targetPreset]);

  const captureCurrentPreset = (): CameraPreset | null => {
    const controls = controlsRef.current;
    if (!controls) return null;
    return {
      position: [
        Number(camera.position.x.toFixed(3)),
        Number(camera.position.y.toFixed(3)),
        Number(camera.position.z.toFixed(3)),
      ],
      target: [
        Number(controls.target.x.toFixed(3)),
        Number(controls.target.y.toFixed(3)),
        Number(controls.target.z.toFixed(3)),
      ],
    };
  };

  // Apply initial camera preset once per mount / architecture switch (never on drag-end re-renders).
  useEffect(() => {
    if (appliedArchRef.current === architectureId) return;
    appliedArchRef.current = architectureId;
    camera.position.set(...initialPreset.position);
    if (controlsRef.current) {
      controlsRef.current.target.set(...initialPreset.target);
      controlsRef.current.update();
    } else {
      camera.lookAt(...initialPreset.target);
    }
    desiredPosRef.current = null;
    desiredTargetRef.current = null;
  }, [architectureId, camera, initialPreset]);

  // Animate smoothly (or snap under reduced motion) when user clicks preset, Fit Scene, or Reset Camera.
  useEffect(() => {
    if (appliedArchRef.current === null) return;
    if (transitionCounter === lastTransitionRef.current) return;
    lastTransitionRef.current = transitionCounter;
    const next = targetPresetRef.current;
    if (reducedMotion) {
      camera.position.set(...next.position);
      if (controlsRef.current) {
        controlsRef.current.target.set(...next.target);
        controlsRef.current.update();
      } else {
        camera.lookAt(...next.target);
      }
      desiredPosRef.current = null;
      desiredTargetRef.current = null;
      onCameraChangeRef.current(next);
      return;
    }
    desiredPosRef.current = new Vector3(...next.position);
    desiredTargetRef.current = new Vector3(...next.target);
  }, [transitionCounter, camera, reducedMotion]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    const desiredPos = desiredPosRef.current;
    const desiredTarget = desiredTargetRef.current;
    if (!controls || !desiredPos || !desiredTarget) return;

    const delta = Math.min(rawDelta, 0.1);
    const alpha = Math.min(1, delta * 8);
    camera.position.lerp(desiredPos, alpha);
    controls.target.lerp(desiredTarget, alpha);
    controls.update();

    if (
      camera.position.distanceTo(desiredPos) < 0.04 &&
      controls.target.distanceTo(desiredTarget) < 0.04
    ) {
      camera.position.copy(desiredPos);
      controls.target.copy(desiredTarget);
      controls.update();
      desiredPosRef.current = null;
      desiredTargetRef.current = null;
      onCameraChangeRef.current(targetPresetRef.current);
    }
  });

  const handleInteractionStart = () => {
    // Cancel camera transition immediately when the user grabs the canvas.
    desiredPosRef.current = null;
    desiredTargetRef.current = null;
  };

  const handleInteractionEnd = () => {
    const preset = captureCurrentPreset();
    if (preset) {
      onCameraChangeRef.current(preset);
    }
  };

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enableRotate
      enableZoom
      enablePan
      minDistance={3.5}
      maxDistance={42}
      maxPolarAngle={Math.PI * 0.49}
      onStart={handleInteractionStart}
      onEnd={handleInteractionEnd}
    />
  );
}
