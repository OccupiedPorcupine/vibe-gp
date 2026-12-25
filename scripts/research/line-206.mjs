// #206 research: lines compared by total curvature and a kinematic lap. node scripts/research/line-206.mjs spa,monza (env V, TAB, QI).
// Lone laps in the physics: QP=1 node --import ./scripts/research/line-206-qp.mjs scripts/ai-check.mjs monza 2 0 expert
const root=new URL('../..',import.meta.url).pathname.replace(/\/$/,'');
globalThis.location??={search:''};globalThis.matchMedia??=()=>({matches:false,addEventListener(){}});globalThis.Path2D??=class{};
const {TRACKS}=await import(root+'/src/tracks/index.js');
const {TrackPath}=await import(root+'/src/trackPath.js');
const ai=await import(root+'/src/ai.js');

// minimum-curvature lat by FISTA on the exact quadratic E = sum |p[i-m]-2p[i]+p[i+m]|^2 with box limits
globalThis.qp=(m,iters)=>(P,{hi,lo})=>{
  const N=P.N;const nx=new Float64Array(N),nz=new Float64Array(N);for(let i=0;i<N;i++){nx[i]=P.leftX(i);nz[i]=P.leftZ(i);}
  const cx=P.px,cz=P.pz;
  const w=(i)=>((i%N)+N)%N;
  const grad=(lat,g)=>{ // returns energy
    const ax=new Float64Array(N),az=new Float64Array(N);let E=0;
    for(let i=0;i<N;i++){const a=w(i-m),b=w(i+m);
      ax[i]=(cx[a]+nx[a]*lat[a])-2*(cx[i]+nx[i]*lat[i])+(cx[b]+nx[b]*lat[b]);
      az[i]=(cz[a]+nz[a]*lat[a])-2*(cz[i]+nz[i]*lat[i])+(cz[b]+nz[b]*lat[b]);E+=ax[i]*ax[i]+az[i]*az[i];}
    for(let j=0;j<N;j++){const a=w(j-m),b=w(j+m);
      const dx=ax[a]+ax[b]-2*ax[j],dz=az[a]+az[b]-2*az[j];g[j]=2*(nx[j]*dx+nz[j]*dz);}
    return E;};
  const L=16*2; // Lipschitz bound of the gradient
  let x=new Float64Array(N),y=new Float64Array(N),xp=new Float64Array(N),g=new Float64Array(N),t=1;
  const clamp=(v,i)=>Math.min(hi[i],Math.max(lo[i],v));
  for(let it=0;it<iters;it++){
    grad(y,g);
    for(let i=0;i<N;i++)xp[i]=x[i];
    for(let i=0;i<N;i++)x[i]=clamp(y[i]-g[i]/L,i);
    const tn=(1+Math.sqrt(1+4*t*t))/2;
    for(let i=0;i<N;i++)y[i]=x[i]+((t-1)/tn)*(x[i]-xp[i]);
    t=tn;
  }
  return x;};
globalThis.qp1=globalThis.qp(1,+(process.env.QI??20000));
globalThis.qp2=globalThis.qp(2,+(process.env.QI??20000));
globalThis.qp3=globalThis.qp(3,+(process.env.QI??20000));
await import('./line-206-qp.mjs');
const variants=JSON.parse(process.env.V??'[{"n":"base"},{"n":"it20000","iters":20000}]');
const ids=(process.argv[2]??'spa,monza,montreal,monaco,suzuka').split(',');
for(const id of ids){
  const P=new TrackPath(TRACKS.find(t=>t.id===id));
  const res=[];
  for(const v of variants){
    const t0=performance.now();
    const line=ai.racingLine(P,{learned:null,iters:v.iters??600,latOverride:v.fn?globalThis[v.fn]:null});
    line.profile(null,0.6);
    const ms=performance.now()-t0;
    // path length per sample and curvature
    const N=P.N;const X=[],Z=[];for(let i=0;i<N;i++){X.push(P.px[i]+P.leftX(i)*line.lat[i]);Z.push(P.pz[i]+P.leftZ(i)*line.lat[i]);}
    let T=0,Len=0,K2=0;const seg=[];
    for(let i=0;i<N;i++){const j=(i+1)%N;const d=Math.hypot(X[j]-X[i],Z[j]-Z[i]);seg.push(d);Len+=d;T+=d/ Math.max(3,(line.vlim[i]+line.vlim[j])/2);}
    for(let i=0;i<N;i++){const a=(i-2+N)%N,c=(i+2)%N;let dh=Math.atan2(X[c]-X[i],Z[c]-Z[i])-Math.atan2(X[i]-X[a],Z[i]-Z[a]);dh=Math.atan2(Math.sin(dh),Math.cos(dh));const k=dh/((seg[a]+seg[i]+seg[(i+1)%N]+seg[(i+N-1)%N])/2);K2+=k*k*seg[i];}
    res.push({n:v.n,line,T,Len,K2,ms});
  }
  console.log(id.padEnd(8),res.map(r=>`${r.n}: len ${r.Len.toFixed(0)} m, int k^2 ${r.K2.toFixed(3)}, lap ${r.T.toFixed(2)} s, ${r.ms.toFixed(0)} ms`).join(' | '));
  if(process.env.TAB){
    const base=res[0].line;const N=P.N;
    // corners: slowest points under 130 km/h, separated by 300 m
    const vl=base.vlim;const cand=[...vl.keys()].filter(i=>vl[i]<36).sort((a,b)=>vl[a]-vl[b]);const picks=[];
    for(const i of cand){if(picks.every(p=>Math.abs(p-i)*P.ds>300&&Math.abs(p-i)*P.ds<P.length-300))picks.push(i);if(picks.length>=+process.env.TAB)break;}
    for(const i of picks){
      const rows=[];
      for(const r of res){
        const out=[];
        for(const d of [-80,-40,0,40,100,200]){
          const j=(i+Math.round(d/P.ds)+N)%N;
          // apex side: side the line is heading at the apex: sign of heading change over +-30m around apex
          const a=(i-15+N)%N,c=(i+15)%N;let dh=P.heading[c]-P.heading[a];dh=Math.atan2(Math.sin(dh),Math.cos(dh));
          const lim=r.line.limits(j*P.ds);const L=r.line.lat[j];const share=dh>0? (L-lim.right)/(lim.left-lim.right) : (lim.left-L)/(lim.left-lim.right);
          // heading + = ? treat: left turn (dh>0 in this frame may be right): print both orientation consistently by choosing side so apex share is max
          out.push(share);
        }
        // orient so apex is the high side
        const o=out[2]>=0.5?out:out.map(x=>1-x);
        rows.push(`${r.n.padEnd(10)} ${o.map(x=>x.toFixed(2)).join(' ')}`);
      }
      console.log(`  corner s ${(i*P.ds).toFixed(0)} ${(vl[i]*3.6).toFixed(0)} km/h  [-80 -40 apex +40 +100 +200]\n    `+rows.join('\n    '));
    }
  }
}
