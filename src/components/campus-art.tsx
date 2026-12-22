// Decorative workspace illustration. All geometry is independent of site data.
export function CampusArt() {
  return <svg className="st-campus" aria-hidden="true" viewBox="0 0 540 240" fill="none">
    <defs>
      <linearGradient id="s-glass" x1="0" x2="1" y1="0" y2="1">
        <stop stopColor="#377f79"/><stop offset="1" stopColor="#98ccbd"/>
      </linearGradient>
      <g id="s-palm">
        <path fill="#69998a" d="M-4 1C-4-46 0-84 0-123H3C1-69 6-35 5 1z"/>
        <path fill="#357966" d="M2 0C0-41 4-82 1-122H4C4-78 8-23 8 0z"/>
        <g fill="#387e69">
          <path d="M2-120Q-38-137-55-103L-37-114-35-111-26-116-28-112Q-12-121 2-118M2-120Q-34-112-25-75L-22-93-19-91-18-99-16-96Q-9-112 2-120M1-120Q40-134 53-99L37-111 36-109 29-114 30-110Q11-121 1-118M0-122Q22-153 48-136L37-137 38-135 27-137 30-134Q15-133 0-118"/>
          <path d="M0-119Q-2-151-36-153L-23-146-27-145-16-140-21-140Q-10-134 0-119M1-120Q-7-153 19-162L13-154 16-153 10-147 14-148Q5-137 1-120" fill="#63a88e"/>
          <path d="M1-120Q36-117 29-78L23-93 22-90 20-99 17-95Q13-111 1-120M1-120Q-22-147-52-131L-38-131-40-128-29-129-31-126Q-14-127 1-120" fill="#50987e"/>
        </g>
      </g>
      <g id="s-hedge" fill="#559782"><path d="M0 0Q0-21 16-19Q31-40 41-17Q56-25 62 0Z"/></g>
    </defs>
    <circle cx="358" cy="86" r="58" fill="#f9d48e"/>
    <path d="M141 85h122c-6-10-20-10-29-9-7-23-37-23-44-3-7-3-14-2-22 5-13-1-22 1-27 7Zm310-41h101c-8-9-20-5-25-7-11-15-29-14-37 1-11-4-30-1-39 6Z" fill="#fff" opacity=".81"/>
    <path d="M0 175q20-35 75-26 43-39 72-17 57-38 102-19 30-33 79 3 64-20 93 6 87-22 134 12v103H0Z" fill="#a7d4bf"/>
    <g opacity=".65"><use href="#s-palm" transform="translate(157 180) scale(.55)"/><use href="#s-palm" transform="translate(125 192) scale(.43)"/></g>
    <path d="M80 151 238 117v86H80Z" fill="#d2ebdb"/>
    <path d="m70 149 171-36v7L70 155Z" fill="#549183"/>
    {Array.from({length: 6},(_,i) => <path key={i} d={`M${94+21*i} ${160-3*i}l14-2v${26+i*3}h-14Z`} fill="#86b9ae"/>)}
    <path d="M344 129 540 103v99H344Z" fill="#f9faf0"/>
    <path d="m352 126 196-27v8l-196 27Z" fill="#468775"/>
    <path fill="url(#s-glass)" d="m362 152 178-14v59H362Z"/>
    {Array.from({length: 9},(_,i)=><path key={i} d={`M${378+i*19} 138v64`} stroke="#e7f2e8" strokeWidth={i%3 ? 2 : 8}/>)}
    <path d="M201 202V102l112-39v139Z" fill="#f7fbef"/>
    <path d="M313 63l67 35v105h-67Z" fill="#a1ccbf"/>
    <path d="m192 101 121-42 76 38v8l-76-38-121 42Z" fill="#387762"/>
    <path d="M216 125v76h87V100Z" fill="url(#s-glass)"/>
    <path d="M217 146 303 130v71h-86Z" fill="#32766c" opacity=".72"/>
    <path d="M239 115v85m30-92v92m-53-44 86-11m-86-8 86-20" stroke="#edfaf2" strokeWidth="2.5"/>
    <path d="M324 97v105m10-100v100m10-95v95m10-90v90m10-85v85" stroke="#7fb6aa" strokeWidth="3"/>
    <path d="M173 152l115-20 50 14-124 18Z" fill="#73aea2"/>
    <path d="M173 152v7l41 12 124-18v-7l-124 18Z" fill="#2d675f"/>
    <path d="M205 163v42m116-55v52" stroke="#eff7e8" strokeWidth="9"/>
    <path d="M0 204Q137 194 300 200l247-4v44H0Z" fill="#80b79c"/>
    <path d="M212 199h95l156 41H98Z" fill="#e6f1e4"/>
    <path d="m308 199 170 41H330l-78-35Z" fill="#c5e0d2"/>
    <use href="#s-palm" transform="translate(437 209) scale(1.18)"/>
    <use href="#s-palm" transform="translate(501 207) scale(.84)"/>
    <use href="#s-palm" transform="translate(163 206) scale(.79)"/>
    <g><use href="#s-hedge" x="41" y="201"/><use href="#s-hedge" x="91" y="205"/><use href="#s-hedge" x="140" y="207"/><use href="#s-hedge" x="364" y="202"/><use href="#s-hedge" x="460" y="201"/><use href="#s-hedge" x="509" y="204"/></g>
    <path d="M0 220q157-30 210-13L88 240H0ZM330 209q113-26 210-6v37h-95Z" fill="#528f72"/>
    <path d="M372 221q48-32 73-18 17-19 36 0 17-30 36-16 12-28 43-26v79H445Z" fill="#286757"/>
    <path d="M215 46q6-2 11 3 3-7 9-8m-1-7q5-2 9 2 2-5 7-6" stroke="#438074" strokeWidth="1.7" strokeLinecap="round"/>
  </svg>;
}
