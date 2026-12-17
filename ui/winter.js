// The control panel and the desktop companion share one local calendar.
export function winterActive(mode, d=new Date()) {
  return mode==="on" || (mode!=="off" && ((d.getMonth()===11 && d.getDate()>=20) || (d.getMonth()===0 && d.getDate()<=7)));
}

const t = s => window.i18n?.t?.(s) ?? s;
const range = (n, line) => Array.from({length:n}, (_,i)=>line(i)).join("");
function forest() {
  const branch = (x,y,w,c)=>`<path fill="${c}" d="M${x} ${y}l-${w} ${w*1.65}q${w} ${w*.45} ${2*w} 0z"/>`;
  const fir = (x,y,w,c)=>[0,1,2].map(i=>branch(x,y-i*w*.84,w*(1-.18*i),c)).join("");
  const lights = range(16,i=>{
    const x=14+i*31.5, y=12+15*Math.abs(Math.sin(x*Math.PI/245));
    return `<path stroke="#102137" stroke-width="2" d="M${x} ${y-3}v6"/><ellipse class="blb b${i%3}" cx="${x}" cy="${y+4}" rx="2.7" ry="4"/>`;
  });
  const scene = `<svg aria-hidden="true" viewBox="0 0 500 143" width="100%" xmlns="http://www.w3.org/2000/svg">
  <defs>
   <linearGradient id="sky8" x2="0.22" y2="1"><stop stop-color="#101c39"/><stop offset=".52" stop-color="#244265"/><stop offset="1" stop-color="#8bbecb"/></linearGradient>
   <linearGradient id="aur8" x2="0.2" y2="1"><stop stop-color="#3affcc" stop-opacity="0"/><stop offset=".9" stop-color="#62ffcf" stop-opacity=".48"/><stop offset="1" stop-color="#a8ffee" stop-opacity=".15"/></linearGradient>
   <radialGradient id="lit8"><stop stop-color="#ffc16b"/><stop offset="1" stop-color="#ffc16b" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="500" height="144" fill="url(#sky8)"/>
  <path d="M0 0H476Q296 102 242 64T0 100" fill="url(#aur8)"/>
  ${range(62,i=>`<circle cx="${(i*67)%497}" cy="${8+(i*37)%85}" r="${i%6?.65:1.1}" fill="#f3fbff"/>`)}
  <path d="M0 83L64 44 121 98 184 58 211 75 277 42 356 103 467 56 500 83V143H0" fill="#46688c"/>
  <path d="M236 63L277 42 314 71 277 54 273 60 266 57zM37 61L64 44 108 86 66 57 60 61 54 57Z" fill="#c6e2ec"/>
  <circle cx="328" cy="48" r="13" fill="#fff1bc"/><circle cx="334" cy="44" r="12" fill="#2b4d69"/>
  ${range(26,i=>fir(i*20,94+i*13%17,8+i*7%10,"#22435d"))}
  <path d="M0 118 Q145 80 256 110T500 99V145H0" fill="#afcde0"/>
  ${fir(30,80,31,"#15304a")}${fir(58,99,19,"#174054")}${fir(484,73,36,"#18374d")}
  <g transform="translate(95 49)">
   <path d="M57 33V5H67V38" fill="#622f32"/><path d="M55 5H69" stroke="#fff" stroke-width="4"/>
   <path d="M0 30L23 4 77 30V65H0" fill="#693638"/><path d="M0 30L23 4 45 30V65H0" fill="#aa5140"/>
   <path d="M-7 32L23 0H63L85 32H41L23 10 0 34" fill="#d0e8f7"/>
   <path d="M-6 32L23 0H63L84 30" fill="none" stroke="#fffbee" stroke-linecap="round" stroke-width="5"/>
   <path d="M12 64V37H29V64" fill="#40273a"/>
   <path d="M14 39H27V49H14ZM51 40H70V54H51ZM19 21H26V28H19Z" fill="#ffda79"/>
   <path d="M60 40V55M51 47H71" stroke="#844041" stroke-width="2"/>
   <circle cx="61" cy="47" r="26" fill="url(#lit8)" opacity=".7"/>
   <ellipse cx="22" cy="66" rx="32" ry="6" fill="url(#lit8)"/>
  </g>
  ${fir(83,100,21,"#174554")}${fir(196,102,17,"#164256")}
  <path d="M0 114 Q85 128 204 112T500 117V144H0" fill="#e1f4ff"/>
  <path d="M101 143Q204 126 116 113Q264 123 172 143" fill="#b3d2e8"/>
  <g class="snowguest" transform="translate(252 99)">
   <path d="M9 29Q54 40 51 3Q44 13 32 12T9 29" fill="#d86530"/><path d="M51 3Q44 13 32 12L37 19 43 15 44 24Q51 17 51 3M-14 3L-19 -14 -3 -5M14 3L19 -14 3 -5" fill="#892e30"/>
   <ellipse cy="20" rx="13" ry="14" fill="#f58a39"/><path d="M-17 1Q0 -17 17 1L20 9Q0 24 -20 9Z" fill="#ff9539"/>
   <path d="M-19 8Q0 8 0 14Q8 7 19 8Q0 26 -19 8" fill="#fff7de"/><path d="M-10 6q3 -4 5 0M5 6q3 -4 5 0M-2 11h4" fill="none" stroke="#352439" stroke-width="2"/>
   <path d="M-12 17Q0 21 11 17L21 26" fill="none" stroke="#bc133f" stroke-width="5"/>
  </g>
  <path d="M208 143Q242 119 289 133T405 126L500 110V144" fill="#f7fcff"/>
  <ellipse cx="394" cy="126" rx="58" ry="6" fill="#a2c6de"/>
  ${[0,1,2].map(i=>branch(394,58-i*15,39-i*9,"#d1ede9")+branch(394,54-i*15,39-i*9,["#11625c","#16736a","#23877c"][i])).join("")}
  <g class="baubles">${range(12,i=>{
    const y=55+i*5,x=394+Math.sin(i*2.9)*(9+i*1.85);
    return `<circle cx="${x}" cy="${y}" r="3.5" class="blb b${i%3}"/><circle cx="${x-1}" cy="${y-1}" r="1" fill="#fff"/>`;
  })}</g>
  <g class="parcels">${[351,371,416].map((x,i)=>`<path d="M${x} 125v-${14+i*4}h18V125" class="b${i}"/><path d="M${x+9} 125v-${14+i*4}m-9 5h18" stroke="#fff0bd" stroke-width="3"/>`).join("")}</g>
  <path d="M0 9Q122 40 245 9Q367 40 500 9" fill="none" stroke="#101c30" stroke-width="2"/>
  ${lights}</svg>`;
  return scene;
}

let mode, timer, season;
export function applyWinter(value="auto") {
  mode=value;
  const active=winterActive(mode), root=document.documentElement;
  const panel=document.querySelector("#winter-village");
  if (!timer) timer=setInterval(()=>applyWinter(mode),60000);
  if (!active) {
    root.removeAttribute("data-winter");
    panel?.remove();
    document.querySelector("#winter-snow")?.remove();
    return;
  }
  const now=new Date(), year=now.getFullYear()+(now.getMonth()===11?1:0);
  if (panel && season===year) return;
  season=year;
  root.dataset.winter="";
  const village=document.createElement("section");
  village.id="winter-village";
  village.setAttribute("aria-label",t("Зимняя деревня"));
  village.innerHTML=`<div class="village-picture">${forest()}<button type="button" class="fir-star" aria-label="${t("Звезда на ёлке")}">★</button><span class="winter-wish" role="status"></span></div>
    <div class="village-controls">${range(3,()=>'<button type="button"></button>')}</div>`;
  if (panel) panel.replaceWith(village);
  else document.querySelector("#hero-tip").after(village);
  const snow=document.querySelector("#winter-snow") || document.createElement("div");
  snow.id="winter-snow";
  snow.setAttribute("aria-hidden","true");
  snow.innerHTML=range(42,i=>`<i style="left:${(i*37)%101}%;animation-delay:-${i*7%23}s;animation-duration:${12+i*7%13}s"></i>`);
  document.querySelector("#bg").append(snow);
  const key="winter-"+year;
  let state={};
  try {state=JSON.parse(localStorage.getItem(key)) || {};} catch {}
  const opt=["lights","tree","snow"], names=["Гирлянда","Ёлка","Снег"];
  const choices=[["Янтарь","Леденцы","Сияние"],["С игрушками","С подарками","Без украшений"],["Тихий","Метель","Выключен"]];
  const buttons=village.querySelectorAll(".village-controls button");
  const star=village.querySelector(".fir-star");
  let taps=0;
  function paint() {
    buttons.forEach((b,i)=>{
      const v=[0,1,2].includes(state[opt[i]]) ? state[opt[i]] : 0;
      root.dataset[opt[i]]=v;
      b.textContent=t(names[i])+" · "+t(choices[i][v]);
      b.onclick=()=>{state[opt[i]]=(v+1)%3;paint();};
    });
    village.classList.toggle("visitor",state.fox===true);
    village.querySelector(".winter-wish").textContent=state.fox ? t("С Новым годом!") : "";
    try {localStorage.setItem(key,JSON.stringify(state));} catch {}
  }
  star.onclick=()=>{
    taps++;
    star.style.transform=`rotate(${72*taps}deg) scale(${1+.1*(taps%3)})`;
    if(taps%3===0){state.fox=!state.fox;paint();}
  };
  paint();
}
