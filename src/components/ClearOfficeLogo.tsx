import { useId } from "react";

interface ClearOfficeLogoProps {
  className?: string;
}

export function ClearOfficeLogo({ className = "w-7 h-7" }: ClearOfficeLogoProps) {
  const uid = useId().replace(/:/g, "");
  const squircleClip = `${uid}-sq`;
  const origamiClip = `${uid}-og`;
  const bgGrad = `${uid}-bg`;
  const topSheen = `${uid}-ts`;
  const rimHighlight = `${uid}-rh`;
  const rimOuter = `${uid}-ro`;
  const rightFlap = `${uid}-rf`;
  const creaseFacet = `${uid}-cf`;
  const leftWing = `${uid}-lw`;
  const markShadow = `${uid}-sh`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="24 24 464 464"
      className={className}
      aria-label="ClearOffice"
      role="img"
    >
      <defs>
        <clipPath id={squircleClip}>
          <path d="M 156 24 L 356 24 C 439 24, 488 73, 488 156 L 488 356 C 488 439, 439 488, 356 488 L 156 488 C 73 488, 24 439, 24 356 L 24 156 C 24 73, 73 24, 156 24 Z" />
        </clipPath>

        <clipPath id={origamiClip}>
          <path d="M 248 122 Q 256 114 256 126 L 256 232 L 358 282 Q 368 287 360 295 L 264 382 Q 256 389 248 382 L 158 308 Q 150 301 149 291 L 142 224 Q 141 214 149 207 Z" />
        </clipPath>

        {/* Honed Volcanic Basalt Monolith */}
        <linearGradient id={bgGrad} x1="12%" y1="4%" x2="88%" y2="96%">
          <stop offset="0%" stopColor="#353841" />
          <stop offset="32%" stopColor="#26282F" />
          <stop offset="72%" stopColor="#1B1D22" />
          <stop offset="100%" stopColor="#121418" />
        </linearGradient>

        {/* Subtle Studio Overhead Stone Sheen */}
        <radialGradient id={topSheen} cx="34%" cy="10%" r="72%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.13" />
          <stop offset="48%" stopColor="#FFFFFF" stopOpacity="0.025" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>

        {/* Machined 1.5px Chamfer Rim */}
        <linearGradient id={rimHighlight} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="16%" stopColor="#FFFFFF" stopOpacity="0.11" />
          <stop offset="82%" stopColor="#FFFFFF" stopOpacity="0.03" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.42" />
        </linearGradient>

        <linearGradient id={rimOuter} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.62" />
        </linearGradient>

        {/* Honed Limestone Right Folded Wing */}
        <linearGradient
          id={rightFlap}
          x1="256"
          y1="305"
          x2="358"
          y2="292"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#C9C5BB" />
          <stop offset="34%" stopColor="#DDD9D0" />
          <stop offset="78%" stopColor="#EAE7E0" />
          <stop offset="100%" stopColor="#F2F0EA" />
        </linearGradient>

        {/* Architectural Fold Crease Facet */}
        <linearGradient
          id={creaseFacet}
          x1="256"
          y1="295"
          x2="292"
          y2="305"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#9E9A90" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#CFCBC2" stopOpacity="0.28" />
        </linearGradient>

        {/* Warm Honed Porcelain Left Wing */}
        <linearGradient
          id={leftWing}
          x1="150"
          y1="140"
          x2="256"
          y2="380"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FAF9F6" />
          <stop offset="68%" stopColor="#F1EFE9" />
          <stop offset="100%" stopColor="#E4E1D8" />
        </linearGradient>

        <filter id={markShadow} x="-25%" y="-20%" width="150%" height="150%">
          <feDropShadow
            dx="0"
            dy="12"
            stdDeviation="14"
            floodColor="#000000"
            floodOpacity="0.52"
          />
        </filter>
      </defs>

      <g clipPath={`url(#${squircleClip})`}>
        <rect x="24" y="24" width="464" height="464" fill={`url(#${bgGrad})`} />
        <rect x="24" y="24" width="464" height="464" fill={`url(#${topSheen})`} />
        <path
          d="M 157 26.5 L 355 26.5 C 437 26.5, 485.5 75, 485.5 157 L 485.5 355 C 485.5 437, 437 485.5, 355 485.5 L 157 485.5 C 75 485.5, 26.5 437, 26.5 355 L 26.5 157 C 26.5 75, 75 26.5, 157 26.5 Z"
          fill="none"
          stroke={`url(#${rimHighlight})`}
          strokeWidth="4.5"
        />
        <path
          d="M 156 24.75 L 356 24.75 C 438.4 24.75, 487.25 73.6, 487.25 156 L 487.25 356 C 487.25 438.4, 438.4 487.25, 356 487.25 L 156 487.25 C 73.6 487.25, 24.75 438.4, 24.75 356 L 24.75 156 C 24.75 73.6, 73.6 24.75, 156 24.75 Z"
          fill="none"
          stroke={`url(#${rimOuter})`}
          strokeWidth="1.5"
        />
      </g>

      <g filter={`url(#${markShadow})`}>
        <g clipPath={`url(#${origamiClip})`}>
          <rect x="255" y="220" width="130" height="180" fill={`url(#${rightFlap})`} />
          <polygon points="256,232 292,249 256,390" fill={`url(#${creaseFacet})`} />
          <rect x="130" y="100" width="126.5" height="300" fill={`url(#${leftWing})`} />
        </g>
      </g>
    </svg>
  );
}
