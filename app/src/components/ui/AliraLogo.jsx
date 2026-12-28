import React, { useEffect, useId, useState } from 'react';

const PAL={spatial:{bg1:"#0b1020",bg2:"#141826",gc:"#38bdf8",gw:"#f59e0b",c1:"#4338ca",c2:"#38bdf8",c3:"#fde68a",w1:"#d97706",w2:"#fbbf24",w3:"#fef3c7",k1:"#fffbeb",k2:"#fcd34d",k3:"#d97706"},bento:{bg1:"#0c1018",bg2:"#182030",gc:"#38bdf8",gw:"#94a3b8",c1:"#0369a1",c2:"#38bdf8",c3:"#e0f2fe",w1:"#475569",w2:"#94a3b8",w3:"#f8fafc",k1:"#ffffff",k2:"#7dd3fc",k3:"#0284c7"},liquid:{bg1:"#0a1026",bg2:"#231842",gc:"#38bdf8",gw:"#e879f9",c1:"#4f46e5",c2:"#38bdf8",c3:"#e0e7ff",w1:"#9333ea",w2:"#c084fc",w3:"#fae8ff",k1:"#ffffff",k2:"#e879f9",k3:"#7c3aed"},wabisabi:{bg1:"#1a1714",bg2:"#2a241e",gc:"#84a98c",gw:"#d4a373",c1:"#3f5e4d",c2:"#84a98c",c3:"#e9edc9",w1:"#9c5d2c",w2:"#d4a373",w3:"#faedcd",k1:"#fefae0",k2:"#e0b07b",k3:"#9c5d2c"},swiss:{bg1:"#0e0e0e",bg2:"#1c1c1c",gc:"#a1a1aa",gw:"#ff3b30",c1:"#52525b",c2:"#e4e4e7",c3:"#ffffff",w1:"#b91c1c",w2:"#ff3b30",w3:"#fecaca",k1:"#ffffff",k2:"#ff3b30",k3:"#991b1b"},clay:{bg1:"#1a1f2e",bg2:"#262e45",gc:"#818cf8",gw:"#fb7185",c1:"#4338ca",c2:"#818cf8",c3:"#e0e7ff",w1:"#be123c",w2:"#fb7185",w3:"#ffe4e6",k1:"#fff1f2",k2:"#fda4af",k3:"#e11d48"},brutal:{bg1:"#111111",bg2:"#1e1e1e",gc:"#ffffff",gw:"#facc15",c1:"#52525b",c2:"#f4f4f5",c3:"#ffffff",w1:"#ca8a04",w2:"#facc15",w3:"#fef9c3",k1:"#ffffff",k2:"#facc15",k3:"#a16207"},frutiger:{bg1:"#062a42",bg2:"#0b4f6c",gc:"#38bdf8",gw:"#34d399",c1:"#0284c7",c2:"#38bdf8",c3:"#e0f2fe",w1:"#059669",w2:"#34d399",w3:"#d1fae5",k1:"#ffffff",k2:"#7dd3fc",k3:"#0284c7"},terminal:{bg1:"#040a06",bg2:"#071c10",gc:"#06b6d4",gw:"#4ade80",c1:"#0f766e",c2:"#14b8a6",c3:"#a7f3d0",w1:"#15803d",w2:"#4ade80",w3:"#ecfccb",k1:"#f7fee7",k2:"#86efac",k3:"#16a34a"},synthwave:{bg1:"#140824",bg2:"#2b0b42",gc:"#22d3ee",gw:"#f43f5e",c1:"#2563eb",c2:"#22d3ee",c3:"#cffafe",w1:"#be123c",w2:"#f43f5e",w3:"#ffe4e6",k1:"#fff1f2",k2:"#fb7185",k3:"#e11d48"},nordic:{bg1:"#111821",bg2:"#1e2936",gc:"#7dd3fc",gw:"#f8fafc",c1:"#1e40af",c2:"#38bdf8",c3:"#e0f2fe",w1:"#64748b",w2:"#cbd5e1",w3:"#ffffff",k1:"#ffffff",k2:"#bae6fd",k3:"#0284c7"},stealth:{bg1:"#000000",bg2:"#121215",gc:"#71717a",gw:"#e4e4e7",c1:"#27272a",c2:"#71717a",c3:"#d4d4d8",w1:"#52525b",w2:"#d4d4d8",w3:"#ffffff",k1:"#ffffff",k2:"#e4e4e7",k3:"#71717a"}};

function readSkin(){return (typeof document!=='undefined'&&document.documentElement.getAttribute('data-skin'))||'spatial';}
export function AliraLogo({size=34,radius=10,style}){
  const uid=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const [skin,setSkin]=useState(readSkin);
  useEffect(()=>{
    if(typeof document==='undefined'||typeof MutationObserver==='undefined')return;
    const ob=new MutationObserver(()=>setSkin(readSkin()));
    ob.observe(document.documentElement,{attributes:true,attributeFilter:['data-skin','data-theme']});
    setSkin(readSkin());
    return()=>ob.disconnect();
  },[]);
  const p=PAL[skin]||PAL.spatial;
  const g=(n)=>`al-${n}-${uid}`;
  return(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width={size} height={size} role="img" aria-label="Alira" style={{display:'block',borderRadius:radius,pointerEvents:'none',userSelect:'none',WebkitTouchCallout:'none',flexShrink:0,...style}}>
      <defs>
        <linearGradient id={g('bg')} x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor={p.bg1}/><stop offset="100%" stopColor={p.bg2}/></linearGradient>
        <radialGradient id={g('gc')} cx="25%" cy="28%" r="55%"><stop offset="0%" stopColor={p.gc} stopOpacity="0.22"/><stop offset="100%" stopColor={p.gc} stopOpacity="0"/></radialGradient>
        <radialGradient id={g('gw')} cx="72%" cy="72%" r="55%"><stop offset="0%" stopColor={p.gw} stopOpacity="0.22"/><stop offset="100%" stopColor={p.gw} stopOpacity="0"/></radialGradient>
        <linearGradient id={g('c')} x1="0.15" y1="0.95" x2="0.7" y2="0.05"><stop offset="0%" stopColor={p.c1}/><stop offset="50%" stopColor={p.c2}/><stop offset="100%" stopColor={p.c3}/></linearGradient>
        <linearGradient id={g('w')} x1="0.85" y1="0.95" x2="0.3" y2="0.05"><stop offset="0%" stopColor={p.w1}/><stop offset="52%" stopColor={p.w2}/><stop offset="100%" stopColor={p.w3}/></linearGradient>
        <linearGradient id={g('m')} x1="0" y1="0.5" x2="1" y2="0.5"><stop offset="0%" stopColor={p.c1} stopOpacity="0.85"/><stop offset="50%" stopColor={p.c2} stopOpacity="0.55"/><stop offset="100%" stopColor={p.w2} stopOpacity="0.9"/></linearGradient>
        <radialGradient id={g('k')} cx="50%" cy="62%" r="52%"><stop offset="0%" stopColor={p.k1}/><stop offset="45%" stopColor={p.k2}/><stop offset="100%" stopColor={p.k3}/></radialGradient>
        <radialGradient id={g('h')} cx="50%" cy="55%" r="50%"><stop offset="0%" stopColor={p.k2} stopOpacity="0.55"/><stop offset="100%" stopColor={p.k2} stopOpacity="0"/></radialGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${g('bg')})`}/>
      <rect width="512" height="512" rx="116" fill={`url(#${g('gc')})`}/>
      <rect width="512" height="512" rx="116" fill={`url(#${g('gw')})`}/>
      <circle cx="256" cy="296" r="96" fill={`url(#${g('h')})`}/>
      <path d="M 116 404 C 176 340, 336 340, 396 404 C 350 382, 304 368, 256 368 C 208 368, 162 382, 116 404 Z" fill={`url(#${g('m')})`}/>
      <path d="M 108 408 C 130 298, 184 166, 232 94 C 244 76, 268 76, 280 94 C 296 120, 316 168, 330 220 C 294 170, 268 156, 256 156 C 232 156, 204 204, 182 288 C 166 346, 146 396, 108 408 Z" fill={`url(#${g('c')})`} fillOpacity="0.92"/>
      <path d="M 404 408 C 382 298, 328 166, 280 94 C 268 76, 244 76, 232 94 C 216 120, 196 168, 182 220 C 218 170, 244 156, 256 156 C 280 156, 308 204, 330 288 C 346 346, 366 396, 404 408 Z" fill={`url(#${g('w')})`} fillOpacity="0.88"/>
      <path d="M 256 226 C 256 226, 290 274, 290 302 C 290 322, 275 338, 256 338 C 237 338, 222 322, 222 302 C 222 274, 256 226, 256 226 Z" fill={`url(#${g('k')})`}/>
    </svg>
  );
}
