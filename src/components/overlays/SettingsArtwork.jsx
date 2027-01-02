import { useId } from 'react';
import pluginArtwork from '../../../docs/plugin-development/plugin-art.svg';

// 各分类共享星轨和配色。图形按 214 × 148 画布居中，装饰不会占用交互区域。
const illustrations = {
  general: (
    <>
      <path d="M101 24h12q4 0 5 4l2 8q4 1 8 4l8-4q4-2 7 1l5 5q3 3 1 7l-4 8q2 4 3 8l9 2q4 1 4 5v8q0 4-4 5l-9 2q-1 4-3 8l4 8q2 4-1 7l-5 5q-3 3-7 1l-8-4q-4 2-8 3l-2 9q-1 4-5 4h-12q-4 0-5-4l-2-9q-4-1-8-3l-8 4q-4 2-7-1l-5-5q-3-3-1-7l4-8q-2-4-3-8l-9-2q-4-1-4-5v-8q0-4 4-5l9-2q1-4 3-8l-4-8q-2-4 1-7l5-5q3-3 7-1l8 4q4-3 8-4l2-8q1-4 5-4Z" />
      <circle cx="107" cy="76" r="21" fill="#4879ea" stroke="white" strokeWidth="7" />
    </>
  ),
  appearance: (
    <>
      <path
        d="M144 49h9q9 0 9 9v10q0 8-8 9l-40 5q-8 1-8 9v8"
        fill="none"
        stroke="#5988ee"
        strokeWidth="6"
      />
      <rect x="55" y="29" width="92" height="40" rx="11" />
      <path d="M67 40h50m9 0h5" stroke="white" opacity=".8" strokeWidth="5" />
      <rect x="95" y="91" width="22" height="40" rx="9" fill="#ffda75" stroke="#efa943" />
      <path d="M106 116v4" stroke="#ec9e39" strokeWidth="4" />
    </>
  ),
  editor: (
    <>
      <rect x="54" y="37" width="106" height="80" rx="16" />
      <path d="M69 51h1m10 0h1m10 0h1" stroke="#daeaff" strokeWidth="5" />
      <path
        d="M89 70 76 82l13 12M125 70l13 12-13 12M114 65l-14 34"
        stroke="white"
        fill="none"
        strokeWidth="6"
      />
    </>
  ),
  ai: (
    <>
      <rect x="48" y="40" width="114" height="81" rx="16" />
      <path d="M67 63h42M67 81h23M67 99h19" stroke="white" strokeWidth="6" />
      <path d="M100 73v16" stroke="white" strokeWidth="3" />
      <path d="M110 81h27M97 99h26" stroke="white" strokeWidth="6" opacity=".38" />
      <path
        d="M151 13q4 26 30 30-26 4-30 30-4-26-30-30 26-4 30-30Z"
        fill="#ffda75"
        stroke="#f2b549"
      />
    </>
  ),
  renderer: (
    <>
      <path d="M54 77a54 48 0 0 1 108 0c0 19-16 25-32 22-12-2-16 5-12 13 9 21-64 14-64-35Z" />
      <g stroke="none">
        <circle cx="79" cy="70" r="9" fill="#fff" />
        <circle cx="101" cy="51" r="9" fill="#ffe18c" />
        <circle cx="128" cy="55" r="9" fill="#ffc0ce" />
        <circle cx="141" cy="78" r="9" fill="#9cf0db" />
        <ellipse cx="89" cy="98" rx="10" ry="8" fill="#305aba" />
      </g>
    </>
  ),
  notes: (
    <>
      <rect x="68" y="26" width="82" height="100" rx="14" />
      <path d="M62 49h13M62 67h13M62 85h13M62 103h13" stroke="#bfd6ff" strokeWidth="6" />
      <path d="M92 61h38M92 77h38M92 93h24" stroke="white" strokeWidth="5" />
      <path d="M119 27v20l8-6 8 6V27Z" stroke="none" fill="#ffdf8e" />
    </>
  ),
  shortcuts: (
    <>
      <rect x="41" y="41" width="132" height="73" rx="14" />
      <path d="M59 60h96M63 77h88" stroke="white" strokeWidth="9" strokeDasharray="2 14" />
      <path d="M61 95h6m17 0h46m17 0h6" stroke="white" strokeWidth="8" />
    </>
  ),
  quickSnapshot: (
    <>
      <path d="M52 63q0-13 13-13h15l6-12q2-4 7-4h28q5 0 7 4l6 12h15q13 0 13 13v40q0 13-13 13H65q-13 0-13-13Z" />
      <circle cx="107" cy="81" r="23" fill="#4c74dd" stroke="white" strokeWidth="6" />
      <path d="M97 81a10 10 0 0 1 10-10" fill="none" stroke="#b9d5ff" strokeWidth="5" />
      <circle cx="145" cy="64" r="5" fill="#ffdf8e" stroke="none" />
    </>
  ),
};

/** 共用星轨画布。传入的动态字形自行控制位置，静态设置图标保留倾角与渐变。 */
export default function SettingsArtwork({ section, children }) {
  const id = useId();
  if (section === 'languages') {
    return <img className="settings-feature__art" src={pluginArtwork} alt="" draggable={false} />;
  }
  return (
    <svg className="settings-feature__art" viewBox="0 0 214 148" fill="none" aria-hidden="true">
      <defs>
        <pattern id={id + '-dots'} width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.15" fill="#719efa" />
        </pattern>
        <linearGradient id={id + '-blue'} x1=".15" y1="0" x2=".78" y2="1">
          <stop stopColor="#87c5ff" />
          <stop offset="1" stopColor="#4469ed" />
        </linearGradient>
      </defs>
      <ellipse cx="103" cy="77" rx="91" ry="58" fill={`url(#${id}-dots)`} opacity=".35" />
      <ellipse
        cx="108"
        cy="79"
        rx="102"
        ry="29"
        transform="rotate(-24 108 79)"
        stroke="#79a4ff"
        strokeWidth="1.5"
        opacity=".58"
      />
      <g strokeLinejoin="round" strokeLinecap="round" strokeWidth="2">
        {children ?? (
          <g transform="rotate(-10 108 74)" stroke="#457cfa" fill={`url(#${id}-blue)`}>
            {illustrations[section]}
          </g>
        )}
        {section !== 'ai' && (
          <path
            d="M43 28q1 10 11 12-10 1-11 11-2-10-12-11 10-2 12-12"
            fill="#ffda75"
            stroke="#f2b549"
          />
        )}
        <path d="M179 104q1 8 9 9-8 2-9 10-2-8-9-10 7-1 9-9Z" fill="#91b9ff" stroke="#5382f2" />
        <circle cx="31" cy="122" r="4.4" fill="#80b4ff" />
        <circle cx="185" cy="30" r="5" fill="#f1f8ff" stroke="#729bfd" />
        <path d="M113 10v11m-5.5-5.5h11M19 74v9m-4.5-4.5h9" stroke="#689eff" strokeWidth="2.3" />
      </g>
    </svg>
  );
}
