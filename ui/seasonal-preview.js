import * as T from "/vendor/three/build/three.module.js";
import {seasonal,disposeSeasonal} from "./seasonal.js";

const pieces=[
  ["santa","Зимний колпак","Новый год"],
  ["scarf","Вязаный шарф","Мороз и снег"],
  ["party","Праздничный колпак","День рождения"],
  ["witch","Шляпа со звёздами","Хэллоуин"],
  ["umbrella","Бирюзовый зонт","Дождь"],
  ["fan","Веер с цветами","Жара"]
];

// Cache two stills per item. No animation loop, resident GPU context or VRM load.
export function showCostumes(container) {
  if (container.childElementCount) return;
  const t=s=>window.i18n?.t?.(s) ?? s;
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setSize(520,360);
  try {
    const scene=new T.Scene();
    scene.add(new T.HemisphereLight(0xfffaf3,0x9ca3c4,1.9));
    const key=new T.DirectionalLight(0xfff0da,2.1);
    key.position.set(-2,4,3);
    scene.add(key);
    const cards=document.createDocumentFragment();
    for (const [kind,title,when] of pieces) {
      const mesh=seasonal(T,kind,1);
      scene.add(mesh);
      try {
        const center=new T.Box3().setFromObject(mesh).getCenter(new T.Vector3());
        const views=[.22,-1.03].map(turn=>{
          const cam=new T.OrthographicCamera(-1,1,1,-1,.01,8);
          cam.position.copy(center).add(new T.Vector3(Math.sin(turn),kind==="umbrella"?.52:.2,Math.cos(turn)));
          cam.lookAt(center);cam.updateMatrixWorld();
          const bb=new T.Box3(), pos=mesh.geometry.attributes.position, v=new T.Vector3();
          for(let i=0;i<pos.count;i++) bb.expandByPoint(v.fromBufferAttribute(pos,i).applyMatrix4(cam.matrixWorldInverse));
          const size=bb.getSize(v), half=Math.max(size.y,size.x*360/520)*.535;
          const mid=bb.getCenter(v);
          cam.top=mid.y+half;cam.bottom=mid.y-half;
          cam.left=mid.x-half*520/360;cam.right=mid.x+half*520/360;
          cam.updateProjectionMatrix();renderer.render(scene,cam);
          return renderer.domElement.toDataURL();
        });
        const button=document.createElement("button"), image=new Image(), label=document.createElement("b"), detail=document.createElement("small");
        image.src=views[0];image.alt="";
        button.type="button";button.setAttribute("aria-pressed","false");
        label.textContent=t(title); detail.textContent=t(when);
        button.append(image,label,detail);
        button.onclick=()=>{
          const alt=button.getAttribute("aria-pressed")!=="true";
          image.src=views[+alt];
          button.setAttribute("aria-pressed",String(alt));
        };
        cards.append(button);
      } finally {disposeSeasonal(mesh);}
    }
    container.replaceChildren(cards);
  } finally {renderer.dispose();renderer.forceContextLoss();}
}
