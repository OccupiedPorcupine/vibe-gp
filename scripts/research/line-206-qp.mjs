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
globalThis.__NOPACE=true;
if(process.env.QP)globalThis.__LAT=globalThis.qp(+process.env.QP,+(process.env.QI??6000));
