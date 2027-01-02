import { Box, useComputedColorScheme } from "@mantine/core";

export interface AnimatedOrbitLogoProps {
  height?: number;
  durationSec?: number;
}

/**
 * Orbit emblem with the HSG Globe in the center (squish-and-back animation)
 * and the dot smoothly orbiting behind and in front of the globe.
 */
export function AnimatedOrbitLogo({
  height = 56,
  durationSec = 2.8,
}: AnimatedOrbitLogoProps) {
  const colorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });
  const isDark = colorScheme === "dark";
  const color = isDark ? "#f8fafc" : "#111827";
  const width = Math.round(height * (100 / 60));
  const globeSize = Math.round(height * 0.56);

  return (
    <Box
      aria-label="Orbit"
      style={{
        position: "relative",
        width,
        height,
        display: "inline-block",
        color,
      }}
    >
      <style>{`
        .orbit-globe-center {
          position: absolute;
          left: 50%;
          top: 50%;
          transform: translate(-50%, -50%);
          width: ${globeSize}px;
          height: ${globeSize}px;
          border-radius: 50%;
          background-color: var(--mantine-color-body);
          display: flex;
          align-items: center;
          justify-content: center;
          pointer-events: none;
          z-index: 2;
        }
      `}</style>

      {/* 1. Back half of the orbit ring + back dot (behind the globe) */}
      <svg
        viewBox="0 0 100 60"
        width={width}
        height={height}
        style={{
          position: "absolute",
          inset: 0,
          display: "block",
          overflow: "visible",
          zIndex: 1,
        }}
      >
        <defs>
          <path
            id="orbit-ring-back-path"
            d="M 8,30 A 42,13 0 1,1 92,30 A 42,13 0 1,1 8,30"
          />
        </defs>
        <g transform="rotate(-26 50 30)">
          <path
            d="M 8,30 A 42,13 0 1,1 92,30"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          <path
            d="M 11.5,30 A 38.5,10.2 0 1,1 88.5,30"
            fill="none"
            stroke="currentColor"
            strokeWidth={0.9}
            opacity={0.75}
          />
          <circle r={4} fill="currentColor">
            <animateMotion
              dur={`${durationSec}s`}
              repeatCount="indefinite"
              rotate="auto"
            >
              <mpath href="#orbit-ring-back-path" />
            </animateMotion>
            <animate
              attributeName="r"
              values="5.6;4.7;3.6;3.0;3.2;4.1;5.2;5.8;5.6"
              keyTimes="0;0.125;0.25;0.375;0.5;0.625;0.75;0.875;1"
              calcMode="linear"
              dur={`${durationSec}s`}
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="0;1;1;0;0"
              keyTimes="0;0.04;0.46;0.5;1"
              calcMode="discrete"
              dur={`${durationSec}s`}
              repeatCount="indefinite"
            />
          </circle>
        </g>
      </svg>

      {/* 2. Center HSG Globe with squish-and-back animation */}
      <div className="orbit-globe-center">
        <img
          src="/hsg-globe.png"
          alt=""
          draggable={false}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            display: "block",
            filter: isDark ? "invert(1)" : undefined,
          }}
        />
      </div>

      {/* 3. Front half of the orbit ring + front dot (in front of the globe) */}
      <svg
        viewBox="0 0 100 60"
        width={width}
        height={height}
        style={{
          position: "absolute",
          inset: 0,
          display: "block",
          overflow: "visible",
          pointerEvents: "none",
          zIndex: 3,
        }}
      >
        <defs>
          <path
            id="orbit-ring-front-path"
            d="M 8,30 A 42,13 0 1,1 92,30 A 42,13 0 1,1 8,30"
          />
        </defs>
        <g transform="rotate(-26 50 30)">
          <path
            d="M 92,30 A 42,13 0 1,1 8,30"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          <path
            d="M 88.5,30 A 38.5,10.2 0 1,1 11.5,30"
            fill="none"
            stroke="currentColor"
            strokeWidth={0.9}
            opacity={0.75}
          />
          <circle r={4} fill="currentColor">
            <animateMotion
              dur={`${durationSec}s`}
              repeatCount="indefinite"
              rotate="auto"
            >
              <mpath href="#orbit-ring-front-path" />
            </animateMotion>
            <animate
              attributeName="r"
              values="5.6;4.7;3.6;3.0;3.2;4.1;5.2;5.8;5.6"
              keyTimes="0;0.125;0.25;0.375;0.5;0.625;0.75;0.875;1"
              calcMode="linear"
              dur={`${durationSec}s`}
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="1;0;0;1;1"
              keyTimes="0;0.04;0.46;0.5;1"
              calcMode="discrete"
              dur={`${durationSec}s`}
              repeatCount="indefinite"
            />
          </circle>
        </g>
      </svg>
    </Box>
  );
}
