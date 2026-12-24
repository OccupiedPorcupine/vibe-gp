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
// coarse-to-fine: solve on every D-th sample (D = 8, 4, 2, 1), each level starting from the one before (linear interpolation)
function solveLevel(P, hi, lo, D, init, iters, mu = 0) {
  const N = P.N, M = Math.floor(N / D);
  const idx = Array.from({ length: M }, (_, j) => j * D);
  const nx = idx.map((i) => P.leftX(i)), nz = idx.map((i) => P.leftZ(i)), cx = idx.map((i) => P.px[i]), cz = idx.map((i) => P.pz[i]);
  const h = idx.map((i) => hi[i]), l = idx.map((i) => lo[i]);
  const w = (i) => ((i % M) + M) % M;
  let x = Float64Array.from(idx, (i) => init[i]), y = Float64Array.from(x), xp = new Float64Array(M), g = new Float64Array(M), t = 1;
  const ax = new Float64Array(M), az = new Float64Array(M);
  const s0 = D * P.ds, c2 = 1 / (s0 * s0 * s0 * s0), c1 = mu / (s0 * s0);
  const L = 32 * c2 + 8 * c1, dx = new Float64Array(M), dz = new Float64Array(M);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < M; i++) {
      const a = w(i - 1), b = w(i + 1);
      ax[i] = cx[a] + nx[a] * y[a] - 2 * (cx[i] + nx[i] * y[i]) + cx[b] + nx[b] * y[b];
      az[i] = cz[a] + nz[a] * y[a] - 2 * (cz[i] + nz[i] * y[i]) + cz[b] + nz[b] * y[b];
    }
    for (let i = 0; i < M; i++) { const b = w(i + 1); dx[i] = cx[b] + nx[b] * y[b] - cx[i] - nx[i] * y[i]; dz[i] = cz[b] + nz[b] * y[b] - cz[i] - nz[i] * y[i]; }
    for (let j = 0; j < M; j++) {
      const a = w(j - 1), b = w(j + 1);
      g[j] = 2 * c2 * (nx[j] * (ax[a] + ax[b] - 2 * ax[j]) + nz[j] * (az[a] + az[b] - 2 * az[j])) + 2 * c1 * (nx[j] * (dx[a] - dx[j]) + nz[j] * (dz[a] - dz[j]));
    }
    xp.set(x);
    for (let i = 0; i < M; i++) x[i] = Math.min(h[i], Math.max(l[i], y[i] - g[i] / L));
    const tn = (1 + Math.sqrt(1 + 4 * t * t)) / 2;
    for (let i = 0; i < M; i++) y[i] = x[i] + ((t - 1) / tn) * (x[i] - xp[i]);
    t = tn;
  }
  // back to every sample: linear interpolation (the tail past the last coarse sample holds its last value into the first)
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const f = i / D, j = Math.floor(f), u = f - j;
    const a = Math.min(j, M - 1), b = (a + 1) % M;
    out[i] = x[a] + (x[b] - x[a]) * (j >= M - 1 ? Math.min(1, (i - (M - 1) * D) / D) : u);
  }
  return out;
}
globalThis.qpm = (levels, iters, mu = 0) => (P, { hi, lo }) => {
  let lat = new Float64Array(P.N);
  levels.forEach((D, n) => { lat = solveLevel(P, hi, lo, D, lat, iters[n], mu); });
  return lat;
};
if (process.env.QM) { const [lv, it] = process.env.QM.split(':').map((s) => s.split(',').map(Number)); globalThis.__LAT = globalThis.qpm(lv, it); }
globalThis.qpm1 = globalThis.qpm([8, 4, 2, 1], [600, 300, 200, 150]);
globalThis.qpm2 = globalThis.qpm([8, 4, 2, 1], [300, 150, 100, 60]);
globalThis.qpm3 = globalThis.qpm([16, 8, 4, 2, 1], [400, 200, 150, 100, 60]);
for (const [n, mu] of [['a', 1e-5], ['b', 1e-4], ['c', 1e-3], ['d', 1e-2]]) globalThis['qpmu' + n] = globalThis.qpm([8, 4, 2, 1], [300, 150, 100, 60], mu);
