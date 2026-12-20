/** Original vector landscape built from layered contours and screen-printed grain. */
export function Coast({ portrait = false }: { portrait?: boolean }) {
  return (
    <svg
      className="coast"
      viewBox={portrait ? "0 -202 760 770" : "0 0 760 340"}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="A lighthouse and a sailboat on an illustrated coast, each marked with a bounding box"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#92cadd" />
          <stop offset="1" stopColor="#ffedc8" />
        </linearGradient>
        <linearGradient id="bay" x2=".15" y2="1">
          <stop stopColor="#50b9c3" />
          <stop offset="1" stopColor="#115364" />
        </linearGradient>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <pattern id="slash" width="5" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <path d="M1 0v7" stroke="#092930" opacity=".23" />
        </pattern>
      </defs>
      <path fill="url(#sky)" d={portrait ? "M0 -202h760v430H0z" : "M0 0h760v234H0z"} />
      {portrait && (
        <g>
          <path
            fill="#f3f5e1"
            opacity=".8"
            d="M0-51h334l-49-8-60-6-49-13-68 5-18-8-37 12-53 3zM516 -89h244v-26l-47 4-23 8-54-1-56 12z"
          />
          <path
            d="M176-10q10-2 17 4 2-10 13-13m20-6q6-1 9 2 4-8 9-9m42 5q9-2 14 2 1-7 11-11"
            fill="none"
            stroke="#286574"
            strokeWidth="2"
          />
        </g>
      )}
      <circle cx="570" cy="93" r="63" fill="#ffefbb" />
      <path
        fill="#fff5da"
        d="M-30 70H231l-39-5-40-2-26-8-30-3-31 6-16-2-30 6zm474 42h317V87l-85 4-33-4-40 9-51 1-29 8z"
        opacity=".87"
      />
      <path
        fill="#8eb2b4"
        d="m0 167 78-30 61-4 81-38 28-2 17 10 18 2 41 22 39 5 38 16 19-1 48 22 52 4 52 24H0z"
      />
      <path fill="#4a8f9c" d="m760 99-84 23-63 7-68 23-43 5-59 21-111 14h428z" />
      <path fill="#286975" d="m760 133-55 12-27 21-72 9-20 15h174z" />
      <path fill="url(#bay)" d={portrait ? "M0 187h760v385H0z" : "M0 187h760v153H0z"} />
      {Array.from({ length: 110 }, (_, i) => (
        <path
          key={String(i * 17)}
          stroke={i % 4 ? "#f2fbdb" : "#035363"}
          opacity={(i % 5) * 0.09 + 0.06}
          strokeWidth={(i % 3) * 0.65 + 0.5}
          d={`M${((i * 269) % 789) - 30} ${190 + ((i * i * 37) % 149)}h${9 + ((i * 19) % 81)}`}
        />
      ))}
      <path fill="#26545b" d="m0 130 78-13 128 47 77 2 50 16 73 6 21 9 56 10-98 16-385 21Z" />
      <path
        fill="#172f38"
        d="m-20 98 99 24 65 25 77-7 54 19 39 1 57 23-29 9-5 24-64 4-32 19-7 31L82 330l-100 12z"
      />
      <path fill="#b9c65e" d="m0 96 138 43 90-7 85 22 57 29-78-11-76 2-36 22-90 9L0 178z" />
      <path fill="#ecad69" d="m338 169 32 14-28 9-5 24-26-11 13-27-50 30-7 26-30 5-3 31-73 36 42-69 45-42z" />
      <path fill="url(#slash)" d="M140 183l159-5 72 5-33 33-98 24-5 30-100 46z" />
      <path fill="#eff3da" d="M247 70h22l10 81-43 1z" />
      <path fill="#abd4cc" d="M259 70h10l10 81-19 1z" />
      <path fill="#ea5730" d="M244 91h28l3 22h-34z" />
      <path d="M239 67h38v7h-38zm3-2V49l16-11 16 11v16z" fill="#122d35" />
      <path d="M247 54h21v10h-21z" fill="#ffdb83" />
      <path stroke="#102929" strokeWidth="2" d="M258 37v-9m0 24v13m-20 4V58m39 11V58" />
      <path fill="#fff1d4" d="M187 134h48v19h-48z" />
      <path fill="#e36236" d="m181 135 16-14h28l15 14z" />
      <path fill="#153738" d="M200 141h7v12h-7zm18 0h6v6h-6z" />
      <path fill="#3c654a" d="m0 162 47 10 54-3 44 14 65-19 52-4 71 16-69-1-82 40L0 251z" />
      <path
        fill="#122f32"
        d="M0 179l85 12 35 43 97-16-7 40-97 27 35 41 80 14H0zM760 255l-33 17-44 10-23 23-83 8-46 27h229z"
      />
      <path fill="#67925b" d="m760 244-43 20-40 9-14 20-44 5-44 17-55 25 84-17 42-15 47 3 27-25 40-2Z" />
      <path fill="#fdf2d4" d="M535 219l-40-3 40-61zm5-52 28 51h-28z" />
      <path d="M537 148v75m-49 0h87l-11 10h-66Z" stroke="#172b31" strokeWidth="2" fill="#172b31" />
      <path stroke="#ffedcf" strokeWidth="2" d="m473 234 109 1-59 5 34 3-37 7" />
      <path
        d="M381 77q8-2 15 4 1-9 10-12m17-12q5-2 10 2 2-7 8-9m-109 52q6-3 12 1 2-7 8-10"
        fill="none"
        stroke="#2d535b"
        strokeWidth="2"
      />
      {portrait && (
        <>
          {Array.from({ length: 36 }, (_, i) => (
            <path
              key={String(i * 83)}
              d={`M${100 + ((i * 83) % 590)} ${345 + ((i * 79) % 140)}h${9 + ((i * 19) % 81)}`}
              stroke="#9fe7d2"
              opacity=".32"
              strokeWidth="1.5"
            />
          ))}
          <path d="M0 317l90-20 177 54 46 45 131 15 33 41 96 4 64 32 123 31v54H0z" fill="#1e5653" />
          <path d="M0 290l82 9 21 21 96 10 100 52 24 35 132 34 85 43 75 4 145 32v40H0z" fill="#142f37" />
          <path d="M760 332l-118-6-105 11-60 39-41 51-76 9-61 49-149 56-46 33h656z" fill="#2a5551" />
          <path d="M760 311l-105 7-77 21-71 49-78 36-92 35-43 43-108 28-68 40h642z" fill="#97ac57" />
          <path d="M760 356l-99-6-112 72-38 17-92 17-38 53-69 30-45 32h493z" fill="#0c3034" />
          {[
            [715, 440, 2.1],
            [652, 421, 1.42],
            [593, 470, 1.7],
            [571, 472, 1.1],
            [410, 524, 1.65],
            [500, 538, 1.3],
            [74, 421, 1.86],
            [122, 458, 1.44],
            [215, 506, 1.95],
            [269, 502, 1.2],
            [312, 523, 0.75],
            [366, 591, 1.73],
          ].map(([x, y, r]) => (
            <g key={x} transform={`translate(${x} ${y}) scale(${r})`}>
              <path
                d="M0-87l-12 30 6-2-13 22 9-2-15 24 9-1-16 21 26-4 3-2v20h5V1l29 5-15-23 9 3-16-26 8 3L6-59l5 2z"
                fill="#0a292d"
              />
            </g>
          ))}
          <path d="M0 448l111-8 79 42 100 19 70 42 136-50 107-1 157-35v116H0Z" fill="#09272c" />
        </>
      )}
      <path
        d={portrait ? "M0 -202h760v770H0z" : "M0 0h760v340H0z"}
        filter="url(#grain)"
        opacity=".21"
        style={{ mixBlendMode: "multiply" }}
      />
      {[
        [225, 19, 66, 143, "Lighthouse"],
        [481, 139, 102, 101, "Sailboat"],
      ].map(([x, y, w, h, title]) => (
        <g key={title} transform={`translate(${x} ${y})`}>
          <rect width={w} height={h} fill="none" stroke="#ddff76" strokeWidth="2" />
          <path d="M-1 -1h81v19H-1z" fill="#ddff76" transform={`translate(0 ${h})`} />
          <text x="6" y={Number(h) + 13} fontSize="12" fontWeight="650" fill="#142328">
            {title}
          </text>
        </g>
      ))}
    </svg>
  );
}
