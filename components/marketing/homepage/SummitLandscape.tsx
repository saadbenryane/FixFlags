import { memo, useId } from 'react'

/** Draw the hero in the first document, with local references for each instance. */
export const SummitLandscape = memo(function SummitLandscape({ className }: { className: string }) {
  const id = useId()
  return (
    <svg className={className} aria-hidden="true" viewBox="0 0 1080 416" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`${id}-day`} x2="0" y2="1"><stop stopColor="#93c5d4"/><stop offset=".42" stopColor="#fce1bd"/><stop offset="1" stopColor="#ffa35e"/></linearGradient>
        <radialGradient id={`${id}-light`}><stop stopColor="#ffbc60"/><stop offset=".54" stopColor="#ffc778" stopOpacity=".68"/><stop offset="1" stopColor="#ffe9c4" stopOpacity="0"/></radialGradient>
        <linearGradient id={`${id}-ridge`} x2=".15" y2="1"><stop stopColor="#485e78"/><stop offset=".75" stopColor="#d68669"/></linearGradient>
        <linearGradient id={`${id}-front`} x2="1" y2=".3"><stop stopColor="#0b2027"/><stop offset=".68" stopColor="#1e3e46"/><stop offset="1" stopColor="#285860"/></linearGradient>
        <path id={`${id}-fir`} d="M0 0l-4 17 2-1-6 14 3-1-7 14 6-2-9 16 6-2-9 16 17-5v9h2v-9l17 5-10-17 7 3-9-17 6 3-7-15 4 2-7-15 2 2Z"/>
        <g id={`${id}-grove`}><use href={`#${id}-fir`} transform="translate(0 19) scale(.74)"/><use href={`#${id}-fir`} x="20"/><use href={`#${id}-fir`} transform="translate(34 28) scale(.68)"/><use href={`#${id}-fir`} transform="translate(51 7) scale(.93)"/><use href={`#${id}-fir`} transform="translate(65 33) scale(.64)"/><use href={`#${id}-fir`} transform="translate(78 20) scale(.76)"/></g>
        <g id={`${id}-stand`}><use href={`#${id}-grove`}/><use href={`#${id}-grove`} transform="translate(88 12) scale(.91)"/><use href={`#${id}-grove`} transform="translate(160 24) scale(.72)"/></g>
      </defs>
      <path fill={`url(#${id}-day)`} d="M0 0h1080v416H0z"/>
      <ellipse cx="819" cy="188" rx="395" ry="341" fill={`url(#${id}-light)`}/>
      <circle cx="829" cy="146" r="76" fill="#fff6ce"/>
      <g fill="#fff5da" opacity=".56">
        <path d="M270 94q130-6 185-19 32 3 58-12l51-4-29 6 43 2-74 9-74 12Z"/>
        <path d="M840 114l128-22 112-4v9Z M592 137l175-13-145 15Z M941 66l87-15h52v2Z"/>
      </g>
      <path fill="#df9673" d="M190 206l244-84 40 14 39-6 32 15 62 21 26-5 90 39 81-22 32-14 22 5 75-34 10 4 36-19 101 26v270H0z"/>
      <path fill={`url(#${id}-ridge)`} d="M48 261l189-100 154 16 55 3 57-30 31-8 20-17 17-1 48-50 34 26 24 10 34 32 23 4 46 33 30 8 24 26 61 21 97-27 88 16v193H0Z"/>
      <path fill="#ffbf84" d="M619 74l34 26 24 10 34 32 23 4 46 33 30 8 24 26-76-20-30-26 3 14-25-17-9-23-22-17 2 11-24-30-8-2 14 34-25-23Z"/>
      <path fill="#ffe2bd" d="M545 136l26-12 48-50 9 24-12-7-5 15-12-1-19 28 2-13Z"/>
      <path fill="#566278" d="M500 188l63-49 42-30-18 23 5 12-29 10-34 41-74 22Z"/>
      <path fill="#637080" d="M650 271l103-25 75-33 60-9 68-34 51-16 73-40v302H766Z"/>
      <path fill="#365664" d="M516 263l85-34 13-1 36-31 56 4 85 43 103 14 186-44v202H350Z"/>
      <path fill="#77929a" d="M470 416l246-132 70-17 114 20-29 129Z"/>
      <path fill="#ffcf90" d="M767 284l107-5-68 9 32 3-93 5 26-6Z M684 313l132-10-41 8 71 2-120 5Z M636 345l192-13-48 9Z"/>
      <path fill="#244855" d="M727 273l82-22 25-18 63-9 80-34 103-16v185l-136-49-112-18Z"/>
      <path fill="#31515c" d="M0 0h96l116 38 107 58 83 18 107 59 77 20 93 62 99 18-267 42L0 303Z"/>
      <path fill="#183844" d="M0 26l134 27 154 78 143 44 104 54 38 28 130 26 43 22-235 47H0Z"/>
      <g fill="#183844"><use href={`#${id}-stand`} transform="translate(405 157) scale(.62) rotate(26)"/><use href={`#${id}-stand`} transform="translate(532 224) scale(.48) rotate(17)"/></g>
      <path fill={`url(#${id}-front)`} d="M0 47l158 49 132 117 171 27 199 97 121 45 204 34H0Z"/>
      <g fill="#102933">
        <use href={`#${id}-stand`} transform="translate(283 125) rotate(16) scale(1.3)"/><use href={`#${id}-stand`} transform="translate(459 242) rotate(17) scale(.92)"/>
        <path d="M0 86l174 22 82 54 58 71 114 30 121 59 152 94H0Z"/>
        <use href={`#${id}-stand`} transform="translate(1080 127) scale(-1.25 1.25) rotate(23)"/>
        <use href={`#${id}-stand`} transform="translate(914 252) scale(-.69 .69) rotate(11)"/>
        <path d="M1080 208l-93 50-66 45-157 38-55 35-85 40h456Z"/>
      </g>
      <g fill="#081e26"><use href={`#${id}-stand`} transform="translate(132 40) scale(2.1) rotate(19)"/><use href={`#${id}-grove`} transform="translate(1086 168) scale(-2.5 2.5) rotate(8)"/>
        <path d="M0 100l185 20 188 139 95 62 133 95H0ZM1080 322l-97 20-164 74h261Z"/>
      </g>
      <g fill="none" stroke="#284554" strokeWidth="3" strokeLinecap="round"><path d="M690 51q10 0 17 6 4-9 14-13M735 72q9 0 14 5 3-7 11-10M718 87q5 0 9 3 3-6 8-7"/></g>
    </svg>
  )
})
