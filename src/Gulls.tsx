import type { CSSProperties } from 'react'

// Layered, cut-paper headlands leave the centre of the bay open for the drop target.
function Pine({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path fill="#234e50" d="M-2 0v-13h-15l8-15h-5l8-16h-4L0-69l11 25H7l8 16h-5l8 15H2V0Z" />
      <path fill="#528269" d="M0-69l11 25H7l8 16h-5l8 15H0Z" />
      <path fill="#37655b" d="M0-44h7L0-36Zm0 16h10L0-18Z" />
    </g>
  )
}

// The origin is the point of impact. Mirror the entire surf for the opposite shore.
function Breaker({ transform, period, offset }: { transform: string; period: number; offset: number }) {
  return (
    <g
      transform={transform}
      className="breaker"
      style={{ animationDuration: period + 's', animationDelay: -offset + 's' }}
    >
      <g className="crest">
        <path fill="#128ca1" d="M-18 2 9-12 34-10 62-3 113 2 49 7Z" />
        <path fill="#70e1d3" d="M-18 2 9-12 37-9 62-3 31-4 17-1Z" />
        <path fill="#f3ffef" d="M-15 0 7-14 23-14 19-12 46-9 28-7 9-9 2-4Z" />
      </g>
      <g className="wash">
        <path fill="#8de4da" d="M-44 1 -10-4 34-2 106 3 65 5 79 8 13 11Z" />
        <path fill="#effff5" d="M-51 0 -18-5 19-4 44 0 84 2 26 4 42 7 1 5Z M58 11l47-2-26 4Z" />
      </g>
      <g className="splash">
        <path
          fill="#8be1dc"
          d="M-26 0 -40-15 -23-11 -31-31 -9-19 -13-42 1-28 7-14 25-25 20-12 38-15 24-3 7 3Z"
        />
        <path
          fill="#f6fffa"
          d="M-30-4 -45-17 -39-18 -28-14 -30-24 -38-32 -32-34 -24-31 -14-21 -9-19 -15-39 -23-46 -16-47 -6-41 1-32 0-26 5-21 7-14 19-25 28-25 17-17 16-10 34-16 41-14 25-8 20-4 10-6 2-15 -4-12 -18-20 -13-9Z"
        />
        <path fill="#dffff6" d="M-33-3 -9-6 0-4 3-12 10-5 30-3 19 2 -7 3Z M-2-20l-5-12 6 5Z" />
      </g>
      <path
        className="spray"
        fill="#f7fffb"
        d="M-52-32l-7-6 7 1 3 6Z M-30-52l-2-8 6 4v6Z M-9-56l3-8 3 5-3 5Z M17-41l4-8 3 5-4 5Z M42-24l7-5-1 6-7 2Z M-1-34l3-4 2 4-3 3Z"
      />
    </g>
  )
}

function RockCrab() {
  return (
    <g transform="translate(67 586) rotate(11) scale(.85)">
      <ellipse rx="32" ry="4" fill="#112e43" opacity=".45" />
      {[-1, 1].map((side) => (
        <g key={side} transform={`scale(${side} 1)`}>
          <path fill="none" stroke="#d84931" strokeWidth="4" d="M8-9 21-8 23 0M13-14 27-11 31-3" />
          <g transform="translate(14 -14)">
            <g className="pincer" style={{ animationDelay: side > 0 ? '-.22s' : '0s' }}>
              <path fill="#d44128" d="M0 2 13-2 20-18 14-19 10-7 0-5Z" />
              <path fill="#ff6538" d="M11-10 9-19 15-27 16-18 25-24 26-16 19-9Z" />
              <path fill="#ff9e5a" d="M9-19 15-27 13-18 11-15Z" />
            </g>
          </g>
        </g>
      ))}
      <path fill="#e0442b" d="M-19-14 -10-21H11L19-14 15-6 6-2H-8L-16-7Z" />
      <path fill="#ff7849" d="M-19-14 -10-21H11L19-14 10-8H-11Z" />
      <g className="crabEyes">
        {[-8, 8].map((x) => (
          <g key={x} transform={`translate(${x} -22)`}>
            <circle r="6" fill="#fff8da" />
            <circle cx="1.5" r="3" fill="#152743" />
          </g>
        ))}
      </g>
      <path d="M-4-14Q0-9 4-14" fill="none" stroke="#7f302a" strokeWidth="2" />
    </g>
  )
}

// Local waterline at y=0. The fish land at x=132.
function Skipper({ transform, delay }: { transform: string; delay: number }) {
  return (
    <g transform={transform} className="skipper" style={{ '--start': delay + 's' } as CSSProperties}>
      <g clipPath="url(#aboveWater)">
        <g className="fish">
          <path fill="currentColor" d="M-15 0 -24-9 -22 0 -24 8ZM-5-5 -8-11 5-8 10 0Z" />
          <path fill="currentColor" d="M-17 0Q0-18 17 0Q0 15-17 0" />
          <path fill="#fff6cd" d="M-14 1Q1 6 17 0Q1 15-14 1" />
          <path fill="#fff6cd" opacity=".8" d="M-6-6 -2-8 2 4H-3Z" />
          <circle cx="9" cy="-2" r="2" fill="#183b53" />
        </g>
      </g>
      {[0, 132].map((x) => (
        <g key={x} transform={`translate(${x} 0)`} fill="#dbfff8">
          <ellipse className="fishRing" rx="36" ry="5" stroke="#dbfff8" strokeWidth="2" fill="none" />
          <path
            className="fishDrops"
            d="M-8 0 -22-12 -15-11ZM-3-6 -9-21 -4-18ZM4 0 14-16 18-16ZM12 1 25-6 21-2Z"
          />
        </g>
      ))}
    </g>
  )
}

function NightSky() {
  const stars = [
    [74, 102],
    [122, 156],
    [199, 117],
    [265, 54],
    [324, 149],
    [387, 82],
    [405, 211],
    [483, 124],
    [533, 57],
    [647, 92],
    [726, 38],
    [806, 75],
    [853, 133],
    [950, 53],
    [988, 153],
    [1044, 106],
    [1094, 182],
    [1227, 96],
    [1298, 151],
    [1360, 85],
    [1375, 201],
    [279, 310],
    [92, 260],
    [953, 248],
    [26, 303],
    [218, 215],
    [478, 36],
    [858, 31],
    [1193, 239],
    [1280, 196],
    [352, 183],
    [560, 120],
  ]
  return (
    <g className="nightSky">
      <g className="aurora" fill="url(#northernLights)">
        <path d="M-80-20H940Q619 2 389 134T-80 252Z" />
        <path opacity=".6" d="M-80-20H795Q508 23 259 161L-80 207Z" />
      </g>
      <g transform="translate(568 12) rotate(-23)">
        <g className="meteor">
          <path fill="url(#beam)" d="M0-2 154 0 0 2Z" />
          <circle r="2.8" fill="#fffbe3" />
        </g>
      </g>
      <g fill="#fff3d6">
        {stars.map(([x, y], i) =>
          i % 5 === 0 ? (
            <g key={x} transform={`translate(${x} ${y})`}>
              <path
                className="twinkle"
                style={{ animationDelay: -i * 0.57 + 's' }}
                d="M0-6 1.5-1.4 5 0 1.5 1.4 0 6-1.5 1.4-5 0-1.5-1.4Z"
              />
            </g>
          ) : (
            <circle key={x} cx={x} cy={y} r={1 + (i % 3) * 0.55} opacity={0.53 + (i % 4) * 0.13} />
          )
        )}
      </g>
      <g className="moon">
        <circle cx="1175" cy="172" r="115" fill="url(#moonlight)" />
        <circle cx="1175" cy="172" r="61" fill="#b3dcff" opacity=".09" />
        <path fill="#fff3c2" d="M1181 124 A49 49 0 1 0 1223 185 A42 42 0 0 1 1181 124Z" />
        <path fill="#ffdfa0" d="M1134 153Q1132 202 1180 211L1198 215A49 49 0 0 1 1134 153Z" />
      </g>
    </g>
  )
}

function Headland() {
  return (
    <g className="headland">
      <path fill="#54778a" d="M0 420 112 434 186 456 253 487 262 522 309 534 335 558H0Z" />
      <path fill="#345464" d="m0 457 62-11 51 58 51-29 56 63 38-27 20 23 54 24H0Z" />
      <path fill="#446475" d="m78 486 53-24 22 20-6 71H95Z" />
      <path fill="#809498" d="m132 462 68 18-6 27-47 46 6-71Zm83 18 39 8 8 34-20 19Z" />
      <path fill="#a7b2a7" d="m216 479 38 9-1 18-26-8Z" />
      <path
        fill="#508167"
        d="M0 412 87 432 169 438 236 472 258 492 211 482 186 496 141 472 91 463 74 476 0 449Z"
      />
      <path fill="#92ac69" d="m6 420 92 8 94 12 64 49-67-22-46 5-39-22Z" />
      <path fill="#b6bf76" d="m111 434 79 6 43 32-63-17Z" />
      <path fill="#547563" d="m66 448 75 1 51-5-42-6Z" />
      <g transform="translate(165 282)">
        <path fill="#f9eed1" d="m-17 49 33 1 12 110h-56Z" />
        <path fill="#c4d1d2" d="M-17 49h14l-1 111h-24Z" />
        <path fill="#819eaf" d="m-17 49 6 1-7 110h-10Z" />
        <path fill="#f66943" d="M-19 72h37l3 24h-43Zm-5 49h47l3 24h-52Z" />
        <path fill="#b34132" d="M-19 72h16v24h-19Zm-5 49h20v24h-22Z" />
        <path fill="#243e4b" d="M-28 43h55v7l-10 4h-35l-10-4Zm11 0V20h34v23Z" />
        <path fill="#ffc858" d="M-12 24h8v15h-8Zm11 0H9v15H-1Z" />
        <path fill="#fff7c5" d="M2 24h7v15H2Z" />
        <path fill="#c4422e" d="M-23 20-7 6H7l16 14Z" />
        <path fill="#fa6842" d="M-5 20 1 6h6l16 14Z" />
        <path fill="#2c4959" d="M-2-4h4V8h-4Zm-4 64h6v8h-6Zm13 43h6v12H7Zm-4 46h8v13H3Z" />
        <path stroke="#28475a" strokeWidth="3" d="M0 7V-20" />
        <path className="pennant" fill="#ff6335" d="M0-20l-32 3 9 5-8 7 31-3Z" />
        <path fill="none" stroke="#2c4959" strokeWidth="2" d="M-26 46V34h52v12M-21 34v10m42-10v10" />
      </g>
      <path fill="#dee0c7" d="M69 421h59v24H69z" />
      <path fill="#fff3d2" d="m102 420 15-18 16 18v25h-31Z" />
      <path fill="#a34334" d="m60 422 15-20h44l-15 20Z" />
      <path fill="#ee744c" d="m101 422 17-22 18 22h-5l-13-15-13 15Z" />
      <path fill="#355460" d="M113 431h8v14h-8Zm-25-4h7v8h-7Z" />
      {[
        [13, 441, 1.47],
        [46, 439, 1.05],
        [65, 450, 0.8],
        [33, 458, 0.74],
        [121, 463, 0.53],
        [207, 465, 0.63],
        [227, 479, 0.38],
      ].map(([x, y, size]) => (
        <Pine key={x} {...{ x, y, size }} />
      ))}
      <path fill="#729099" d="m204 553 24-22 42 2 26-10 17 8 21 25Z" />
      <path fill="#394f5a" d="m204 556 24-25 11 26 34-17 23-17-3 30 20-22 21 25Z" />
      <path fill="#d9eee6" d="m147 558 204-4-9 4-54 3Z" />
      <path fill="#2d5660" opacity=".28" d="m0 556 340 3-150 9 40 5-196 12 128 7L0 615Z" />
    </g>
  )
}

export function Shore() {
  return (
    <svg aria-hidden className="shore" viewBox="0 0 1440 700" preserveAspectRatio="none">
      <defs>
        <clipPath id="aboveWater">
          <path d="M-32 0v-90h200V0Z" />
        </clipPath>
        <linearGradient id="northernLights" x1=".46" y1=".2" x2=".54" y2=".88">
          <stop stopColor="#367cc7" stopOpacity="0" />
          <stop offset=".6" stopColor="#37eac9" stopOpacity=".14" />
          <stop offset="1" stopColor="#75fddd" stopOpacity=".44" />
        </linearGradient>
        <radialGradient id="daylight">
          <stop stopColor="#fff6ba" stopOpacity=".95" />
          <stop offset="1" stopColor="#ffecb3" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="moonlight">
          <stop stopColor="#fff2d2" stopOpacity=".32" />
          <stop offset="1" stopColor="#93bbff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="lastLight">
          <stop stopColor="#ff975c" stopOpacity=".95" />
          <stop offset=".42" stopColor="#fb6a70" stopOpacity=".52" />
          <stop offset="1" stopColor="#da4978" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="beam">
          <stop stopColor="#fff9c7" />
          <stop offset=".52" stopColor="#ffdb79" stopOpacity=".45" />
          <stop offset="1" stopColor="#fff9da" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="lamp">
          <stop stopColor="#ffffee" />
          <stop offset=".3" stopColor="#ffe394" stopOpacity=".72" />
          <stop offset="1" stopColor="#ffdf83" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#5eb9ea" />
          <stop offset=".54" stopColor="#c4edf8" />
          <stop offset="1" stopColor="#ffdfae" />
        </linearGradient>
        <linearGradient id="water" x2=".06" y2="1">
          <stop stopColor="#65d9cd" />
          <stop offset=".4" stopColor="#27b6bb" />
          <stop offset="1" stopColor="#106e9a" />
        </linearGradient>
        <linearGradient id="sunpath" x2="0" y2="1">
          <stop stopColor="#ffe4a5" stopOpacity=".85" />
          <stop offset="1" stopColor="#ffe6ae" stopOpacity="0" />
        </linearGradient>
        <g id="cloud">
          <path fill="#fffcf2" d="m0 52 28-19 35-4 17-20 39-9 42 11 20 25 23-5 22 9 16 12Z" />
          <path fill="#f7f6ee" d="M0 52 97 31l22-31 6 26 56 10 61 16Z" />
          <path fill="#dae9eb" d="m0 52 124-10 118 10Z" />
        </g>
        <path id="distantGull" fill="#315b6a" d="M0 3 10 1l10 5 9-6h10l-10 3-9 8-11-7Z" />
      </defs>
      <path fill="url(#sky)" d="M0 0h1440v529H0z" />
      <ellipse className="horizonGlow" cx="1177" cy="488" rx="415" ry="215" fill="url(#lastLight)" />
      <circle className="sunHalo" cx="1177" cy="288" r="293" fill="url(#daylight)" />
      <g className="settingSun">
        <circle cx="1177" cy="288" r="88" fill="#ffda8b" opacity=".17" />
        <circle cx="1177" cy="288" r="65" fill="#ffe5a3" />
        <circle cx="1177" cy="288" r="58" fill="#ffcb61" />
      </g>
      <NightSky />
      <g className="cirrus" fill="#fffef1">
        <path d="M-30 115 275 80 175 105 360 103 108 121Z M311 92 481 71 398 89Z" />
        <path d="M997 161 1279 120 1208 140 1485 114 1485 141 1216 145Z M1310 172 1450 150 1450 161Z" />
      </g>
      <g className="clouds">
        <use href="#cloud" transform="translate(-92 149) scale(1.36 1.2)" opacity=".87" />
        <use href="#cloud" transform="translate(1287 215) scale(1.45 1.42)" opacity=".96" />
      </g>
      <g className="clouds far">
        <use href="#cloud" transform="translate(213 193) scale(.65 .58)" opacity=".76" />
        <use href="#cloud" transform="translate(1113 272) scale(.97 .61)" opacity=".93" />
        <path
          fill="#fffef6"
          opacity=".7"
          d="m-60 221 377-2-193 6Zm246 12 187-1-106 5Zm836 78 330-2-121 6Zm131 11 86-1-31 4Z"
        />
      </g>
      <g className="flock">
        <use href="#distantGull" transform="translate(326 283) rotate(-8) scale(.75)" />
        <use href="#distantGull" transform="translate(364 259) rotate(8) scale(.48)" />
      </g>
      <g className="flock far">
        <use href="#distantGull" transform="translate(1022 201) rotate(9) scale(.67)" />
        <use href="#distantGull" transform="translate(1063 225) rotate(-4) scale(.42)" />
      </g>
      <path
        className="ridge far"
        fill="#b6ced0"
        d="M0 385 117 392l58 22 102-6 79 47 36 6 108 63H0ZM861 523l144-52 44-4 74-42 38 5 94-39 54 19 131-75v201Z"
      />
      <path
        className="ridge"
        fill="#89b4bc"
        d="M0 424 191 436l89 28 51 3 57 36 94 25H0Zm932 101 109-30 67-23 100-12 101-50 39 9 92-39v154Z"
      />
      <path className="ridge near" fill="#689aaa" d="m1070 530 125-29 44-25 63-16 40-32 42-6 56-35v146Z" />
      <path className="ridge closest" fill="#598c97" d="m1170 522 134-60 29 16 61-12 46-45v110Z" />
      <g className="village">
        <path fill="#557e82" d="m1185 520 31-18 34-8 30-13 33-4 30 43Z" />
        {[
          [1270, 492, 1],
          [1304, 480, 0.84],
          [1210, 515, 0.72],
          [1240, 510, 0.86],
          [1286, 514, 1.1],
          [1324, 505, 0.8],
        ].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path fill="#ffe6b5" d="M-16 0v-16H4l7-8 8 8V0Z" />
            <path fill="#b59482" d="M-16 0v-16H3V0Z" />
            <path fill="#e2714c" d="M-19-15 -11-25H12L21-15H17L11-22 5-15Z" />
            <path className="cottageLights" fill="#485f73" d="M-12-11h5v6h-5Zm21 0h5v8H9Z" />
          </g>
        ))}
      </g>
      <path fill="url(#water)" d="M0 520H1440V700H0Z" />
      <path
        fill="url(#sunpath)"
        d="m1120 520 117 1 29 8-47 8 83 5-116 10 31 4 78 18-107 5 154 46h-311l113-50-94-27 101-14-53-6Z"
      />
      <path className="waterline" fill="#addadb" d="M0 519h1440v4H0Z" />
      <path className="glimmer" fill="#fce6b8" d="M1003 519h287l-63 4h-130Z" />
      <g className="reflections" fill="#fff0c3">
        <path d="M1128 533l157-2-87 6Z" />
        <path d="M1184 552l122-4-28 4Z" />
        <path d="M1117 569l175-6-60 8Z" />
        <path d="M1142 589l91-3-37 5Z" />
      </g>
      <path
        className="ripples far"
        fill="#c5e2dd"
        opacity=".63"
        d="m231 530 365 1-248 8Zm234 21 307-14-46 7-73 2Zm356-22 288 5-67 4Zm-57 26 93-4 160 5-119 3Zm-165 20 77-8 191 5-91 4Zm355 28 82-9 192 5-110 5Z"
      />
      <path
        className="deepWater"
        fill="#308b9e"
        opacity=".55"
        d="m0 618 382-31-106 25 167-3 130 18-216 2-128 16Zm676 77 156-53 145-10-66-6 316-3-126 34 262 44Z"
      />
      <path
        className="deepWater"
        fill="#11638a"
        opacity=".55"
        d="M0 628 232 661 408 643 663 690 887 669 990 687 1440 637v63H0Z"
      />
      <path
        className="deepWater"
        fill="#2ea8b7"
        d="m0 671 321 20 101-28 174 37H0Zm639 28 314-29-47 29Zm453-2 310-54-55 57Z"
      />
      <path
        className="ripples"
        fill="#99d5d0"
        opacity=".65"
        d="m282 576 221-7 40 5-73 2Zm83 45 193 1 69-7-112 4Zm291-24 230-10-123 10Zm113 44 96-8 61 1Zm236 7 157-9-47 8Zm-731 17 76-4 72 6Zm952-56 251-9-60 12Z"
      />
      <g fill="#e4fff8">
        <path className="whitecap" d="M482 605l45-7 12 2 22-2 37 6-43-2-14 2-12-2Z M517 608l30-2-14 3Z" />
        <path className="whitecap" d="M836 628l59-10 21 3 16-2 47 8-51-4-10 3-25-2Z M922 630l24-3-7 3Z" />
        <path
          className="whitecap"
          d="M633 681l61-12 38 4 17-3 54 9-52-4-8 3-40-3-19 5Z M719 681l41-2-27 4Z"
        />
      </g>
      <Headland />
      <g className="seaGlints" fill="#fff8cd">
        {[
          [356, 592],
          [412, 573],
          [785, 620],
          [815, 604],
          [963, 551],
          [1208, 562],
          [1246, 537],
          [1183, 611],
          [391, 656],
        ].map(([x, y], i) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${0.65 + (i % 3) * 0.19})`}>
            <path
              style={{ animationDelay: -i * 1.73 + 's' }}
              d="M0-8 1.7-1.5 10 0 1.7 1.5 0 8-1.7 1.5-10 0-1.7-1.5Z"
            />
          </g>
        ))}
      </g>
      <Skipper transform="translate(486 643)" delay={1.4} />
      <Skipper transform="translate(456 652) scale(.7)" delay={1.8} />
      <g className="windows" fill="#ffd478">
        <path d="M88 427h7v8h-7Zm74-85h4v6h-4Zm11 44h4v10h-4Zm-19-79h7v13h-7Zm10 0h10v13h-10Z" />
        <circle cx="91" cy="431" r="18" fill="url(#lamp)" opacity=".63" />
      </g>
      <g transform="translate(165 313)">
        <g className="beacon">
          <g className="lightSweep" fill="url(#beam)">
            <path d="M0-7 345-60V54L0 7Z" />
            <path d="M0-4 315-24V19L0 4Z" />
          </g>
          <circle className="lantern" r="54" fill="url(#lamp)" />
          <path className="lampGlint" fill="#fffdf0" d="M-39 0 -5-3 0-22 4-3 39 0 4 3 0 21-5 3Z" />
        </g>
      </g>
      <Breaker transform="translate(314 557) scale(.74)" period={5.8} offset={1.4} />
      <g className="boat">
        <path fill="#316777" opacity=".48" d="M1041 579h136l-37 8-37 7Z" />
        <path stroke="#52656a" strokeWidth="3" d="M1115 447v125" />
        <path className="pennant" fill="#e96046" d="m1115 446-28 8 28 5Z" />
        <path fill="#fffcf2" d="m1108 466-57 88 57 5Z" />
        <path fill="#d5e2e5" d="m1108 466-27 76 27 17Z" />
        <path fill="#ee7454" d="M1122 484v76l45-6Z" />
        <path fill="#cf523b" d="m1122 484 24 63-24 13Z" />
        <path fill="#193f52" d="m1047 564 126-1-22 18-83-2Z" />
        <path fill="#faf6e1" d="m1047 564 126-1-9 7-110 1Z" />
        <path className="wake" fill="#d9f1e9" d="m1026 580 89-2 84 1-57 5Z" />
      </g>
      <g className="headland">
        <path fill="#446d77" d="m1440 475-82 26-52 38-36 12-30 23h200Z" />
        <path fill="#315563" d="m1440 525-55 23-27-47 4 58-59 15h137Z" />
        <path fill="#4c7564" d="m1440 448-54 21-75 39-15 17 54-16 44-2 46-19Z" />
        {[
          [1381, 490, 1.04],
          [1407, 479, 1.5],
          [1427, 467, 1.12],
          [1349, 501, 0.59],
        ].map(([x, y, size]) => (
          <Pine key={x} {...{ x, y, size }} />
        ))}
        <path fill="#88c7c3" d="m1243 574 197-2v5l-141 4Z" />
      </g>
      <Breaker transform="translate(1257 575) scale(-.53 .53)" period={6.7} offset={5} />
      <g className="headland">
        <path fill="#62443a" d="M1289 606h76v94h-76Z" />
        <path fill="#956442" d="M1306 611h36v89h-36Z" />
        <path fill="#b88458" d="M1342 611h23v89h-23Z" />
        <path fill="#e0ad77" d="m1289 606 18-7h39l19 7-18 8h-40Z" />
        <path fill="#8f5b3d" d="m1302 606 13-3h23l15 3-10 4h-28Z" />
        <path stroke="#553e38" strokeWidth="20" fill="none" d="m1287 640 34 8 46-5 73 27" />
        <path stroke="#e0bd8b" strokeWidth="14" fill="none" d="m1286 636 35 8 45-5 74 26" />
        <path
          stroke="#b38562"
          strokeDasharray="3 7"
          strokeWidth="14"
          fill="none"
          d="m1286 636 35 8 45-5 74 26"
        />
      </g>
      <Breaker transform="translate(202 645) scale(1.2)" period={4.8} offset={0.2} />
      <g className="headland">
        <path fill="#203f50" d="m0 571 87 18 65 43 91 21 57 47H0Z" />
        <path fill="#40707c" d="m0 571 87 18 65 43-79 5Z" />
        <path fill="#345866" d="m73 637 79-5 91 21-67 13Z" />
        <path fill="#94a487" d="m0 572 87 17 65 43-57-27Z" />
        <path fill="#153649" d="m0 630 121 37 55-1 52 34H0Z" />
      </g>
      <RockCrab />
    </svg>
  )
}
