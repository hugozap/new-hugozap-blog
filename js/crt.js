/* =========================================================================
   hugozap.com: CRT background. Default scene "The Listening Valley"; ?scene=city shows the game's "Sleeping City"
   A port of the Filament game's retro pipeline (see DESIGN.md):
     - the city draws in Canvas2D into a LOW-RES virtual canvas (integer pixel scale S)
     - GL pass 1 COMPOSE: GLSL sky (gradient, stars, moon, clouds) under the city
     - GL pass 2 QUANTISE: snap to the 16-colour palette with ordered dither
     - GL pass 3 BLOOM: warm-weighted glow from the bright pixels
     - GL pass 4 CRT: curvature, scanlines, aperture mask, vignette, grain
   The world answers the reader: reading progress lights windows, finishing a post sends
   a wave of light across the city, hovering a link wakes a few windows, a 404 is a blackout.
   Fallbacks: no WebGL → pixelated 2D canvas. FX off (footer switch / ?fx=0) → CSS-only sky.
   prefers-reduced-motion → the city is drawn still and only redrawn when it changes.
   ========================================================================= */
(function () {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const html = document.documentElement;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Palette (6 core colours → 16-colour hardware palette) ----------
  const P = { midnight: '#0B0E2A', dusk: '#22265A', haze: '#5B5A9E', lilac: '#C9C3F0', tungsten: '#FFB347', ember: '#FF5A5F' };
  const PAL16 = ['#05061A', '#0B0E2A', '#161A42', '#22265A', '#34336E', '#5B5A9E', '#8A85C8', '#C9C3F0',
                 '#F2EEFF', '#FFF1D6', '#FFD08A', '#FFB347', '#E07A2E', '#8A3E2E', '#FF5A5F', '#7A2A48'];

  // ---------- Canvases ----------
  const glc = document.createElement('canvas');
  const src = document.createElement('canvas');
  glc.className = src.className = 'crt-bg';
  glc.setAttribute('aria-hidden', 'true'); src.setAttribute('aria-hidden', 'true');
  const ctx = src.getContext('2d');
  let W = 0, H = 0, S = 2, U = 0.5;

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t, R2 = Math.round;
  function pdisc(cx, cy, r, col) { if (col) ctx.fillStyle = col; for (let dy = -r; dy <= r; dy++) { const dx = Math.floor(Math.sqrt(r * r - dy * dy) + 0.35); ctx.fillRect(cx - dx, cy + dy, dx * 2 + 1, 1); } }
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // ---------- Screen reactions ----------
  const FX = { pulse: 0, win: 0, loss: 0, lossT: 0, curv: 0.02, scan: 1, bloomK: 0.55, dither: 1.0, ditherSky: 0.7 };

  // ---------- GL pipeline (same shaders as the game, trimmed) ----------
  const GLX = {
    ok: false,
    VS: 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv=aPos*0.5+0.5; gl_Position=vec4(aPos,0.0,1.0); }',
    HEAD: '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\nvarying vec2 vUv;\n' +
      'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }\n' +
      'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }\n' +
      'float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+vec2(17.0,9.0); a*=0.5; } return v; }\n',
    FS_COMPOSE: `
      uniform sampler2D uSrc; uniform vec2 uRes; uniform float uTime; uniform vec2 uMoon; uniform float uMoonR; uniform vec2 uOff; uniform float uDark; uniform float uScene;
      const vec3 MID=vec3(0.043,0.055,0.165); const vec3 DUS=vec3(0.133,0.149,0.353); const vec3 HOR=vec3(0.204,0.200,0.431); const vec3 LIL=vec3(0.788,0.765,0.941); const vec3 HAZ=vec3(0.357,0.353,0.620); const vec3 WHT=vec3(0.949,0.933,1.0);
      // "The Listening Valley": a desert sky with the Milky Way and a low crescent moon
      vec3 valleySky(vec2 sp, float y){
        vec3 c=mix(MID*0.75,DUS*0.9,smoothstep(0.0,0.8,y)); c=mix(c,HOR,smoothstep(0.66,0.92,y));
        c+=HAZ*0.12*exp(-pow((y-0.86)*7.0,2.0));                                  // airglow over the ridges
        vec2 m=sp/uRes.y; vec2 dv=normalize(vec2(1.0,-0.55)); vec2 nv=vec2(-dv.y,dv.x);
        float dist=dot(m-vec2(0.55,0.30),nv), along=dot(m,dv);
        float band=exp(-dist*dist/0.020);
        float cloud=fbm(vec2(along*2.6,dist*8.0)+vec2(uTime*0.002,0.0));
        float dust=fbm(vec2(along*4.5+7.0,dist*20.0+3.0));
        float lane=smoothstep(0.48,0.70,dust)*exp(-pow(dist+0.012,2.0)/0.0016);
        float mw=band*(0.30+0.95*cloud)*(1.0-0.85*lane);
        c=mix(c,mix(HAZ,LIL,0.35+0.4*cloud),clamp(mw*0.62,0.0,0.75)*(1.0-smoothstep(0.62,0.85,y)));
        vec2 g=floor(sp/2.0); float h=hash(g);                                      // stars, crowded inside the band
        float th=0.992-0.035*band*cloud;
        if(h>th && y<0.78){ float tw=0.5+0.5*sin(uTime*(0.6+h*3.0)+h*90.0); c=mix(c,(h>0.9985?WHT:LIL),0.30+0.6*tw*tw); }
        float d=length(sp-uMoon), d2=length(sp-uMoon-vec2(uMoonR*0.45,-uMoonR*0.18));   // crescent
        c+=LIL*0.10*exp(-d/(uMoonR*2.0));
        if(d<uMoonR && d2>uMoonR*0.92) c=mix(LIL,WHT,0.3);
        return c;
      }
      void main(){
        vec2 px=vec2(vUv.x,1.0-vUv.y)*uRes; vec2 sp=px+uOff; float y=sp.y/uRes.y;
        vec3 c;
        if(uScene>0.5){ c=valleySky(sp,y); } else {
        c=mix(MID,DUS,smoothstep(0.0,0.6,y)); c=mix(c,HOR,smoothstep(0.5,0.85,y));
        c+=LIL*0.09*exp(-pow((y-0.8)*5.0,2.0));
        vec2 g=floor(sp/2.0); float h=hash(g);
        if(h>0.991 && y<0.62){ float tw=0.5+0.5*sin(uTime*(0.7+h*3.0)+h*90.0); c=mix(c,LIL,0.25+0.6*tw*tw); }
        float d=length(sp-uMoon);
        c+=LIL*0.20*exp(-d/(uMoonR*1.6));
        if(d<uMoonR){ float cr=fbm((sp-uMoon)/uMoonR*2.2+3.0); c=mix(c,mix(LIL,HAZ,smoothstep(0.52,0.72,cr)*0.75),1.0); }
        vec2 q=vec2(sp.x/uRes.y*1.1-uTime*0.010, y*4.5);
        float n=fbm(q*vec2(1.0,2.4)+vec2(0.0,uTime*0.006));
        float band=smoothstep(0.10,0.28,y)*(1.0-smoothstep(0.48,0.66,y));
        float cl=smoothstep(0.50,0.74,n)*band;
        float lit=exp(-length(sp-uMoon)/(uRes.y*0.32));
        vec3 cc=mix(DUS*1.15, mix(HAZ,LIL,0.55), 0.25+0.75*lit);
        c=mix(c,cc,cl*0.8);
        }
        c*=1.0-uDark*0.55;
        vec4 s=texture2D(uSrc,vUv); c=mix(c,s.rgb,s.a);
        gl_FragColor=vec4(c,1.0);
      }`,
    FS_QUANT: `
      uniform sampler2D uA; uniform vec2 uRes; uniform vec3 uPal[16]; uniform float uDither, uDitherSky;
      float b2(vec2 a){ a=floor(a); return fract(dot(a,vec2(0.5,a.y*0.75))); }
      float b4(vec2 a){ return b2(0.5*a)*0.25+b2(a); }
      void main(){
        vec3 c=texture2D(uA,vUv).rgb; vec2 p=floor(vUv*uRes);
        vec3 c1=uPal[0], c2=uPal[0]; float d1=1e9, d2=1e9; vec3 wgt=vec3(0.35,0.5,0.15);
        for(int i=0;i<16;i++){ vec3 d=c-uPal[i]; float e=dot(d*d,wgt);
          if(e<d1){ d2=d1; c2=c1; d1=e; c1=uPal[i]; } else if(e<d2){ d2=e; c2=uPal[i]; } }
        float r=sqrt(d1)/(sqrt(d1)+sqrt(d2)+1e-6);
        float dz = vUv.y>0.34 ? uDitherSky : uDither;
        gl_FragColor=vec4((b4(p) < r*dz) ? c2 : c1,1.0);
      }`,
    FS_BRIGHT: `
      uniform sampler2D uA;
      void main(){ vec3 c=texture2D(uA,vUv).rgb; float l=max(c.r,max(c.g,c.b)); float warm=clamp((c.r-c.b)*2.0,0.0,1.0);
        gl_FragColor=vec4(c*smoothstep(0.70,1.0,l)*(0.2+0.8*warm),1.0); }`,
    FS_BLUR: `
      uniform sampler2D uT; uniform vec2 uDir;
      void main(){ vec3 s=texture2D(uT,vUv).rgb*0.227027;
        s+=texture2D(uT,vUv+uDir*1.3846).rgb*0.3162162; s+=texture2D(uT,vUv-uDir*1.3846).rgb*0.3162162;
        s+=texture2D(uT,vUv+uDir*3.2308).rgb*0.0702703; s+=texture2D(uT,vUv-uDir*3.2308).rgb*0.0702703;
        gl_FragColor=vec4(s,1.0); }`,
    FS_CRT: `
      uniform sampler2D uQ; uniform sampler2D uBloom; uniform vec2 uVRes; uniform float uTime, uCurv, uScan, uPulse, uWin, uLoss, uBloomK;
      void main(){
        vec2 cc=vUv*2.0-1.0; cc*=1.0+uCurv*dot(cc,cc); vec2 uv=cc*0.5+0.5;
        if(uLoss>0.0){ float row=floor(uv.y*uVRes.y/3.0); float r=hash(vec2(row,floor(uTime*14.0))); if(r>0.92) uv.x+=(r-0.96)*0.09*uLoss; }
        vec2 dir=uv-0.5; vec2 ca=dir*2.0*(uPulse*1.2+uLoss*0.6)*smoothstep(0.15,0.5,length(dir))/uVRes;
        vec3 col=vec3(texture2D(uQ,uv+ca).r, texture2D(uQ,uv).g, texture2D(uQ,uv-ca).b);
        col+=texture2D(uBloom,uv).rgb*(uBloomK+uWin*0.8);
        float fy=fract(uv.y*uVRes.y); col*=(1.0-uScan*0.28*smoothstep(0.4,0.95,fy))*(1.0+uScan*0.10);
        float m=mod(gl_FragCoord.x,3.0); vec3 mask=vec3(m<1.0?1.0:0.9,(m>=1.0&&m<2.0)?1.0:0.9,m>=2.0?1.0:0.9); col*=mix(vec3(1.0),mask,0.6);
        if(uLoss>0.0){ float g=dot(col,vec3(0.3,0.59,0.11)); col=mix(col,vec3(g)*vec3(0.78,0.78,1.0),uLoss*0.55); }
        col+=(hash(gl_FragCoord.xy+fract(uTime)*91.7)-0.5)*0.035;
        vec2 v=vUv*(1.0-vUv.yx); col*=pow(clamp(v.x*v.y*20.0,0.0,1.0),0.12);
        col*=1.0+0.012*sin(uTime*55.0);
        vec2 e=smoothstep(vec2(0.0),vec2(0.006),uv)*smoothstep(vec2(0.0),vec2(0.006),1.0-uv); col*=e.x*e.y;
        gl_FragColor=vec4(col,1.0);
      }`,
    init() {
      const gl = glc.getContext('webgl', { antialias: false, premultipliedAlpha: false, alpha: false });
      if (!gl) return false; this.gl = gl;
      try {
        const mk = (fs) => this.program(this.HEAD + fs);
        this.pCompose = mk(this.FS_COMPOSE); this.pQuant = mk(this.FS_QUANT); this.pBright = mk(this.FS_BRIGHT); this.pBlur = mk(this.FS_BLUR); this.pCRT = mk(this.FS_CRT);
      } catch (e) { console.warn('CRT: GL fallback', e); return false; }
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      this.srcTex = this.tex(gl.NEAREST);
      this.pal = new Float32Array(PAL16.flatMap(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)));
      glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ok = false; fallback(); });
      this.ok = true; return true;
    },
    program(fs) {
      const gl = this.gl; const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw gl.getShaderInfoLog(o); return o; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, this.VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw gl.getProgramInfoLog(p);
      p.u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); p.u[a.name.replace('[0]', '')] = gl.getUniformLocation(p, a.name); }
      return p;
    },
    tex(filter) { const gl = this.gl; const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; },
    target(w, h, filter) { const gl = this.gl; const t = this.tex(filter); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, w, h }; },
    resize() {
      const gl = this.gl; const dpr = Math.min(window.devicePixelRatio || 1, 2);
      glc.width = Math.round(innerWidth * dpr); glc.height = Math.round(innerHeight * dpr);
      for (const k of ['A', 'B', 'C', 'D']) if (this[k]) { gl.deleteTexture(this[k].t); gl.deleteFramebuffer(this[k].f); }
      const hw = Math.max(1, W >> 1), hh = Math.max(1, H >> 1);
      this.A = this.target(W, H, gl.LINEAR); this.B = this.target(W, H, gl.NEAREST);
      this.C = this.target(hw, hh, gl.LINEAR); this.D = this.target(hw, hh, gl.LINEAR);
    },
    pass(p, tgt, binds, set) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.f : null);
      gl.viewport(0, 0, tgt ? tgt.w : glc.width, tgt ? tgt.h : glc.height); gl.useProgram(p);
      binds.forEach(([name, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.u[name], i); });
      if (set) set(p.u); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3); },
    render(t) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const sky = Scene.skyParams();
      this.pass(this.pCompose, this.A, [['uSrc', this.srcTex]], u => { gl.uniform2f(u.uRes, W, H); gl.uniform1f(u.uTime, t); gl.uniform2f(u.uMoon, sky.mx, sky.my); gl.uniform1f(u.uMoonR, sky.mr); gl.uniform2f(u.uOff, sky.ox, sky.oy); gl.uniform1f(u.uDark, Scene.black); gl.uniform1f(u.uScene, Scene.id); });
      this.pass(this.pQuant, this.B, [['uA', this.A.t]], u => { gl.uniform2f(u.uRes, W, H); gl.uniform3fv(u.uPal, this.pal); gl.uniform1f(u.uDither, FX.dither); gl.uniform1f(u.uDitherSky, FX.ditherSky); });
      this.pass(this.pBright, this.C, [['uA', this.A.t]]);
      for (const r of [1, 2.2]) {
        this.pass(this.pBlur, this.D, [['uT', this.C.t]], u => gl.uniform2f(u.uDir, r / this.C.w, 0));
        this.pass(this.pBlur, this.C, [['uT', this.D.t]], u => gl.uniform2f(u.uDir, 0, r / this.C.h));
      }
      this.pass(this.pCRT, null, [['uQ', this.B.t], ['uBloom', this.C.t]], u => { gl.uniform2f(u.uVRes, W, H); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uCurv, FX.curv);
        gl.uniform1f(u.uScan, FX.scan); gl.uniform1f(u.uPulse, FX.pulse); gl.uniform1f(u.uWin, FX.win); gl.uniform1f(u.uLoss, FX.loss); gl.uniform1f(u.uBloomK, FX.bloomK); });
    },
  };

  // ---------- The Sleeping City (from the game; layers back→front) ----------
  // sky (GLSL) → plane, shooting star → far skyline → mid skyline with windows → bridge + train → fog
  // → near rooftops (tank, antenna beacon, poles, steam vents) → wire + birds.
  const City = {
    seed: 7, lit: 0.22, litTarget: 0.22, base: 0.22, flicker: 0, wave: -1, black: 0, blackTarget: 0, t: 0, dt: 0.016, px: 0, py: 0, tpx: 0, tpy: 0,
    par(k) { return [-W * 0.03 + this.px * -k * U, this.py * -k * 0.5 * U]; },
    skyParams() { const [ox, oy] = this.par(6); return { mx: W * 0.88, my: H * 0.26, mr: Math.min(W, H) * 0.05, ox: -ox - W * 0.03, oy: -oy }; },
    build() {
      const R = mulberry(this.seed); const hz = H * 0.80; this.hz = hz; const u = U;
      const WW = Math.ceil(W * 1.06);
      const mk = () => { const c = document.createElement('canvas'); c.width = WW; c.height = H; const g = c.getContext('2d'); return [c, g]; };
      { const [c, g] = mk(); const s = g.createLinearGradient(0, 0, 0, hz); s.addColorStop(0, P.midnight); s.addColorStop(0.55, P.dusk); s.addColorStop(1, '#34336E');
        g.fillStyle = s; g.fillRect(0, 0, WW, H); this.sky = c; }
      this.stars = []; for (let i = 0; i < 120; i++) this.stars.push({ x: R() * WW, y: R() * hz * 0.75, p: R() * 6.28, s: 0.5 + R() * 2 });
      this.clouds = []; for (let i = 0; i < 5; i++) this.clouds.push({ x: R() * W * 1.3, y: H * (0.17 + R() * 0.23), w: W * (0.16 + R() * 0.2), sp: (6 + R() * 10) * u, a: 0.08 + R() * 0.06 });
      const prof = (x, lo, hi) => { const d = Math.abs(x / WW - 0.5) * 2; return lerp(lo, hi, clamp((d - 0.45) / 0.35, 0, 1)); };
      { const [c, g] = mk(); g.fillStyle = '#34336E'; let x = -10;
        while (x < WW) { const w = R2((20 + R() * 55) * u), h = R2(H * (prof(x, 0.05, 0.16) + R() * 0.06)); g.fillRect(R2(x), R2(hz - h), w, h + H); if (R() < 0.15) g.fillRect(R2(x + w * 0.45), R2(hz - h - H * 0.05), 1, R2(H * 0.05)); x += w + R() * 4 * u; }
        this.far = c; }
      this.windows = [];
      { const [c, g] = mk(); let x = -15;
        while (x < WW) { const w = R2((50 + R() * 110) * u), h = R2(H * (prof(x + w / 2, 0.10, 0.34) + R() * 0.08)), top = R2(hz + H * 0.04 - h); x = R2(x);
          g.fillStyle = P.dusk; g.fillRect(x, top, w, h + H);
          const r0 = R(); if (r0 < 0.3) { g.beginPath(); g.moveTo(x, top); g.lineTo(x + w / 2, top - H * (0.02 + R() * 0.05)); g.lineTo(x + w, top); g.fill(); }
          else if (r0 < 0.5) { g.fillRect(R2(x + w * 0.3), R2(top - H * 0.03), R2(w * 0.4), R2(H * 0.03)); }
          g.fillStyle = '#34336E'; g.fillRect(x + w - 1, top, 1, h);
          const ww = R2(2 + R() * 2.5), wh = R2(3 + R() * 2.5), gx = ww + 2 + R2(R() * 3), gy = wh + 3 + R2(R() * 3), fill = 0.55 + R() * 0.4;
          const cols = Math.max(1, Math.floor((w - 6) / gx)), rows = Math.floor((Math.min(h, H) - 8) / gy), ox = R2(x + (w - cols * gx) / 2 + 1);
          for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { if (R() > fill) continue;
            this.windows.push({ x: ox + k * gx, y: top + 6 + r * gy, w: ww, h: wh, th: R(), tv: R() < 0.03, hot: R() < 0.06, ph: R() * 6.28, on: 0, flip: 0, wake: 0 }); }
          x += w + 2 + R() * 9 * u; }
        this.mid = c; }
      this.windows.forEach(wd => { wd.th = 0.65 * wd.th + 0.35 * (wd.x / WW); wd.on = wd.th < this.lit ? 1 : 0; });
      { const [c, g] = mk(); const base = R2(H * 0.90); this.nearBase = base; g.fillStyle = '#05061A';
        g.fillRect(0, base, WW, H); let x = 0;
        while (x < WW) { const w = R2((120 + R() * 220) * u), h = R2(H * (0.005 + R() * 0.035)); g.fillRect(x, base - h, w, h + 2); x += w; }
        g.fillStyle = '#34336E'; g.fillRect(0, base, WW, 1);
        g.fillStyle = '#05061A';
        const tx = R2(W * 0.07), ty = R2(base - H * 0.17), tw = R2(W * 0.05), th = R2(H * 0.07); g.fillRect(tx, ty, tw, th); g.beginPath(); g.moveTo(tx - 2, ty); g.lineTo(tx + tw / 2, ty - H * 0.035); g.lineTo(tx + tw + 2, ty); g.fill();
        for (const lx of [tx + 2, tx + tw - 4]) g.fillRect(lx, ty + th, 2, R2(H * 0.10));
        const ax = R2(W * 0.91); this.antenna = [ax, R2(base - H * 0.30)]; g.fillRect(ax - 1, R2(base - H * 0.30), 2, R2(H * 0.30)); g.fillRect(ax - 8, R2(base - H * 0.22), 16, 2); g.fillRect(ax - 5, R2(base - H * 0.26), 10, 2);
        this.poles = [[W * 0.02, base - H * 0.25], [W * 0.98, base - H * 0.22]];
        for (const [px, py] of this.poles) { g.fillRect(R2(px) - 2, R2(py), 3, H); g.fillRect(R2(px) - 11, R2(py) + 3, 22, 2); }
        this.vents = [[W * 0.17, base - H * 0.03], [W * 0.80, base - H * 0.025]];
        for (const [vx, vy] of this.vents) { g.fillRect(R2(vx) - 3, R2(vy), 6, R2(H * 0.03)); g.fillRect(R2(vx) - 5, R2(vy) - 2, 10, 2); }
        this.near = c; }
      this.birds = []; for (let i = 0; i < 7; i++) this.birds.push({ u: 0.08 + R() * 0.84, st: 0, x: 0, y: 0, vx: 0, vy: 0, ph: R() * 6.28, wait: 0 });
      this.steam = []; this.trainX = 0.08; this.plane = { x: -0.2, y: H * 0.2, on: false, next: 6 }; this.shoot = { t: -1, next: 12 }; this.toggleT = 0;
    },
    wireY(u2) { const [ax, ay] = this.poles[0], [bx, by] = this.poles[1]; return [lerp(ax, bx, u2), lerp(ay + 4, by + 4, u2) + Math.sin(u2 * Math.PI) * H * 0.06]; },
    // ---- reactions (called by site.js) ----
    setProgress(f) { this.litTarget = this.base + (1 - this.base) * 0.55 * clamp(f, 0, 1); kick(); },
    celebrate() { this.wave = 0; this.litTarget = Math.min(1, this.litTarget + 0.25); FX.win = 1; kick(); },
    wake(fx) { // a link hover: a few windows near the pointer's x wake up for a moment
      if (!this.windows) return; const cx = fx * W; let n = 0;
      for (const wd of this.windows) { if (Math.abs(wd.x - cx) < W * 0.12 && Math.random() < 0.25) { wd.wake = 1; if (++n > 14) break; } }
      kick();
    },
    startle() { this.flicker = 1; FX.pulse = 1;
      for (const b of this.birds) if (b.st === 0 && Math.random() < 0.6) { const [x, y] = this.wireY(b.u); Object.assign(b, { st: 1, x, y: y - 3, vx: (Math.random() < 0.5 ? -1 : 1) * (80 + Math.random() * 120) * U, vy: (-140 - Math.random() * 80) * U }); }
      kick(); },
    blackout() { this.blackTarget = 0.85; this.litTarget = 0.02; FX.lossT = 1; kick(); },
    update(dt) {
      this.dt = dt; this.t += dt; this.lit += (this.litTarget - this.lit) * Math.min(1, dt * 1.5);
      this.flicker = Math.max(0, this.flicker - dt * 2.2);
      if (this.wave >= 0) { this.wave += dt * 0.9; if (this.wave > 1.6) this.wave = -1; }
      { const bt = this.blackTarget; this.black += clamp(bt - this.black, -dt * 0.8, dt * 1.4); if (this.black < 0.001 && bt === 0) this.black = 0; }
      this.px += (this.tpx - this.px) * Math.min(1, dt * 2); this.py += (this.tpy - this.py) * Math.min(1, dt * 2);
      for (const wd of this.windows) if (wd.wake > 0) wd.wake = Math.max(0, wd.wake - dt * 0.35);
      if (still) return;
      this.trainX += dt * 0.05; if (this.trainX > 1.4) this.trainX = -0.5;
      for (const c of this.clouds) { c.x += c.sp * dt; if (c.x > W * 1.3) c.x = -c.w; }
      this.toggleT -= dt; if (this.toggleT <= 0) { this.toggleT = 0.8 + Math.random() * 1.4; const wd = this.windows[Math.floor(Math.random() * this.windows.length)]; if (wd) wd.flip = wd.flip ? 0 : (wd.th < this.lit ? -1 : 1); }
      for (const b of this.birds) {
        if (b.st === 1) { b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 25 * U * dt; if (b.y < -20 || b.x < -30 || b.x > W + 30) { b.st = 2; b.wait = 3 + Math.random() * 5; } }
        else if (b.st === 2) { b.wait -= dt; if (b.wait <= 0) { b.st = 3; const [tx, ty] = this.wireY(b.u); b.x = tx + (Math.random() < 0.5 ? -1 : 1) * W * 0.4; b.y = ty - H * 0.25; } }
        else if (b.st === 3) { const [tx, ty] = this.wireY(b.u); const dx = tx - b.x, dy = (ty - 3) - b.y, d = Math.hypot(dx, dy); if (d < 1.5) b.st = 0; else { const sp = Math.min(d, 160 * U * dt + d * dt * 1.5); b.x += dx / d * sp; b.y += dy / d * sp; } } }
      for (const [vx, vy] of this.vents) if (Math.random() < dt * 2.5) this.steam.push({ x: vx + (Math.random() - 0.5) * 3, y: vy - 2, r: (5 + Math.random() * 4) * U, a: 0.13, vx: (6 + Math.random() * 6) * U });
      for (let i = this.steam.length - 1; i >= 0; i--) { const s = this.steam[i]; s.y -= 15 * U * dt; s.x += s.vx * dt; s.r += 6 * U * dt; s.a -= 0.045 * dt; if (s.a <= 0) this.steam.splice(i, 1); }
      const pl = this.plane; if (pl.on) { pl.x += dt * 0.035; if (pl.x > 1.2) { pl.on = false; pl.next = 20 + Math.random() * 10; } } else { pl.next -= dt; if (pl.next <= 0) { pl.on = true; pl.x = -0.1; pl.y = H * (0.16 + Math.random() * 0.08); } }
      const sh = this.shoot; if (sh.t >= 0) { sh.t += dt; if (sh.t > 0.9) { sh.t = -1; sh.next = 30 + Math.random() * 20; } } else { sh.next -= dt; if (sh.next <= 0) { sh.t = 0; sh.x = W * (0.15 + Math.random() * 0.5); sh.y = H * (0.05 + Math.random() * 0.15); } }
    },
    draw() {
      const t = this.t; const dim = 1 - this.black; const gl = GLX.ok;
      ctx.clearRect(0, 0, W, H);
      let [ox, oy] = this.par(6);
      if (!gl) {
        ctx.drawImage(this.sky, R2(ox), R2(oy));
        for (const s of this.stars) { const a = 0.35 + 0.45 * Math.sin(t * s.s + s.p); ctx.fillStyle = `rgba(201,195,240,${a})`; ctx.fillRect(R2(s.x + ox), R2(s.y + oy), 1, 1); }
        const sp = this.skyParams(); pdisc(R2(sp.mx + ox + W * 0.03), R2(sp.my + oy), R2(sp.mr), P.lilac);
        for (const c of this.clouds) { ctx.fillStyle = `rgba(201,195,240,${c.a})`; ctx.fillRect(R2(c.x + ox), R2(c.y + oy), R2(c.w), R2(H * 0.018)); }
      }
      const sh = this.shoot; if (sh.t >= 0) { const k = sh.t / 0.9, x = sh.x + k * W * 0.18 + ox, y = sh.y + k * H * 0.08 + oy;
        ctx.strokeStyle = `rgba(255,241,214,${0.9 * (1 - k)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 80 * U, y - 36 * U); ctx.lineTo(x, y); ctx.stroke(); }
      const pl = this.plane; if (pl.on) { ctx.fillStyle = `rgba(201,195,240,${Math.sin(t * 6) > 0.3 ? 0.95 : 0.3})`; ctx.fillRect(R2(pl.x * W + ox), R2(pl.y + oy), 1, 1); }
      [ox, oy] = this.par(12); ctx.drawImage(this.far, R2(ox), R2(oy));
      [ox, oy] = this.par(22); ctx.drawImage(this.mid, R2(ox), R2(oy)); ox = R2(ox); oy = R2(oy);
      const fl = this.flicker > 0 ? (Math.sin(t * 60) > 0 ? 0.35 : 1) : 1; const k = still ? 1 : 1 - Math.exp(-this.dt * 4);
      for (const wd of this.windows) {
        let on = (wd.th < this.lit ? 1 : 0); if (wd.flip) on = wd.flip > 0 ? 1 : 0;
        if (wd.wake > 0.05) on = 1;
        if (this.wave >= 0) { const d = this.wave * 1.3 - (wd.x / W); if (d > 0 && d < 0.25) on = 1.4; }
        wd.on += (on - wd.on) * k;
        const a = Math.min(1, wd.on * fl * dim);
        if (wd.tv && wd.on > 0.5) { ctx.fillStyle = `rgba(201,195,240,${(0.45 + 0.4 * Math.abs(Math.sin(t * (4 + wd.ph)))) * dim})`; ctx.fillRect(wd.x + ox, wd.y + oy, wd.w, wd.h); continue; }
        if (a < 0.05) { ctx.fillStyle = '#161A42'; ctx.fillRect(wd.x + ox, wd.y + oy, wd.w, wd.h); continue; }
        ctx.fillStyle = wd.hot ? `rgba(255,241,214,${a})` : `rgba(255,179,71,${a})`; ctx.fillRect(wd.x + ox, wd.y + oy, wd.w, wd.h);
      }
      const by = R2(H * 0.845 + oy); ctx.fillStyle = '#161A42'; ctx.fillRect(0, by, W, 2);
      const sp70 = Math.max(4, R2(70 * U)); for (let x = ((ox % sp70) + sp70) % sp70; x < W; x += sp70) ctx.fillRect(x, by, 2, R2(H * 0.06));
      const tw = R2(W * 0.24), tx = R2(this.trainX * W * 1.4); ctx.fillStyle = '#161A42'; ctx.fillRect(tx, by - 7, tw, 6);
      ctx.fillStyle = `rgba(201,195,240,${0.7 * dim})`; for (let i = 0; i < 16; i++) ctx.fillRect(tx + 4 + R2(i * (tw - 8) / 16), by - 5, Math.max(1, R2((tw - 8) / 16) - 2), 2);
      const fg = ctx.createLinearGradient(0, this.hz - H * 0.06, 0, this.hz + H * 0.08); fg.addColorStop(0, 'rgba(91,90,158,0)'); fg.addColorStop(0.5, 'rgba(91,90,158,0.22)'); fg.addColorStop(1, 'rgba(11,14,42,0.5)');
      ctx.fillStyle = fg; ctx.fillRect(0, this.hz - H * 0.06, W, H * 0.14);
      [ox, oy] = this.par(36); ctx.drawImage(this.near, R2(ox), R2(oy));
      for (const s of this.steam) { ctx.globalAlpha = Math.min(1, s.a * 4 * dim); pdisc(R2(s.x + ox), R2(s.y + oy), Math.max(1, R2(s.r)), '#34336E'); } ctx.globalAlpha = 1;
      const [ax, ay] = this.antenna; const bl = still ? 1 : (Math.sin(t * 2.2) > 0.6) ? 1 : 0.15;
      ctx.fillStyle = `rgba(255,179,71,${bl * (1 - this.black * 0.8)})`; ctx.fillRect(R2(ax + ox) - 1, R2(ay + oy) - 3, 2, 2);
      ctx.save(); ctx.translate(R2(ox), R2(oy)); ctx.fillStyle = '#05061A';
      for (const dy of [0, 5]) for (let x = 0; x < W * 1.06; x += 1) { const u2 = (x - this.poles[0][0]) / (this.poles[1][0] - this.poles[0][0]); if (u2 < 0 || u2 > 1) continue; const [, y] = this.wireY(u2); ctx.fillRect(x, R2(y + dy), 1, 1); }
      for (const b of this.birds) { if (b.st === 2) continue;
        if (b.st === 0) { const [x, y] = this.wireY(b.u); const bx = R2(x), byy = R2(y); ctx.fillRect(bx - 2, byy - 3, 5, 2); ctx.fillRect(bx + 2, byy - 5, 2, 2); }
        else { const f = Math.sin(t * (b.st === 3 ? 14 : 28) + b.ph) > 0 ? -2 : 1; const bx = R2(b.x), byy = R2(b.y); ctx.fillRect(bx - 3, byy + f, 3, 1); ctx.fillRect(bx, byy, 1, 1); ctx.fillRect(bx + 1, byy + f, 3, 1); } }
      ctx.restore();
      if (this.black > 0) { ctx.fillStyle = `rgba(5,6,26,${this.black * 0.45})`; ctx.fillRect(0, 0, W, H); }
    },
  };

  // ---------- "The Listening Valley" (the blog's own scene) ----------
  // A radio observatory in a desert valley at night. Back→front: sky (GLSL: Milky Way, crescent) → meteors →
  // far ridges → mesas with an optical dome → the radio source and its signal → valley floor, rail track and cable,
  // control building → radio dishes (they slew to track the source; the source follows the pointer) → foreground rocks.
  // Reading locks the dishes on one by one: feed lights go warm, the signal flows to them, data pulses run to the building.
  const Valley = {
    id: 1, seed: 11, lit: 0.12, litTarget: 0.12, base: 0.12, lock: 0, lockTarget: 0, stow: 0, stowTarget: 0,
    black: 0, blackTarget: 0, wave: -1, flicker: 0, t: 0, dt: 0.016, px: 0, py: 0, tpx: 0, tpy: 0,
    par(k) { return [-W * 0.03 + this.px * -k * U, this.py * -k * 0.5 * U]; },
    skyParams() { const [ox, oy] = this.par(6); return { mx: W * 0.115, my: H * 0.16, mr: Math.max(4, Math.min(W, H) * 0.028), ox: -ox - W * 0.03, oy: -oy }; },
    build() {
      const R = mulberry(this.seed); const hz = H * 0.55; this.hz = hz; const WW = Math.ceil(W * 1.06); // horizon in the middle band, where the vistas show it
      const mk = () => { const c = document.createElement('canvas'); c.width = WW; c.height = H; return [c, c.getContext('2d')]; };
      // 2D fallback sky (GL mode draws it in GLSL)
      { const [c, g] = mk(); const s = g.createLinearGradient(0, 0, 0, hz); s.addColorStop(0, '#05061A'); s.addColorStop(0.7, P.midnight); s.addColorStop(1, '#34336E');
        g.fillStyle = s; g.fillRect(0, 0, WW, H);
        for (let i = 0; i < 900; i++) { const a = R(), d = (R() + R() + R() - 1.5) * H * 0.09; const x = a * WW, y = H * 0.55 - a * WW * 0.55 * (H / WW) * 1.6 + d;
          g.fillStyle = `rgba(201,195,240,${0.05 + R() * 0.12})`; g.fillRect(R2(x), R2(y), 2, 2); }
        for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(201,195,240,${0.3 + R() * 0.6})`; g.fillRect(R2(R() * WW), R2(R() * hz * 0.9), 1, 1); }
        this.sky = c; }
      // ridge profile by midpoint displacement
      const ridge = (n, rough) => { const a = new Float32Array(n + 1); a[0] = R(); a[n] = R(); let step = n, amp = 1;
        while (step > 1) { const h = step >> 1; for (let i = h; i < n; i += step) a[i] = (a[i - h] + a[i + h]) / 2 + (R() - 0.5) * amp; step = h; amp *= rough; }
        let lo = Infinity, hi = -Infinity; for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return Array.from(a, v => (v - lo) / (hi - lo || 1)); };
      { const [c, g] = mk(); // far ridges: two bands, the further one lighter (atmospheric perspective)
        const draw = (prof, top, amp, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
          prof.forEach((v, i) => g.lineTo(R2(i / (prof.length - 1) * WW), R2(top + (1 - v) * amp))); g.lineTo(WW, H); g.fill(); };
        draw(ridge(128, 0.55), hz - H * 0.17, H * 0.12, '#34336E');
        draw(ridge(64, 0.6), hz - H * 0.09, H * 0.08, '#22265A');
        this.far = c; }
      { const [c, g] = mk(); // mesas: flat tops, steep sides, a moonlit rim
        g.fillStyle = '#161A42'; this.dome = null; let x = -20;
        while (x < WW) { const w = R2((60 + R() * 140) * U * 2), h = R2(H * (0.03 + R() * 0.07)), gap = R2((30 + R() * 120) * U * 2), top = R2(hz - h + H * 0.03);
          if (R() < 0.75) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + w * 0.12, top + 2); g.lineTo(x + w * 0.15, top); g.lineTo(x + w * 0.85, top); g.lineTo(x + w * 0.88, top + 2); g.lineTo(x + w, H); g.fill();
            g.fillStyle = '#34336E'; g.fillRect(R2(x + w * 0.15), top, R2(w * 0.7), 1); g.fillStyle = '#161A42';
            if (!this.dome && x > WW * 0.72) this.dome = [R2(x + w * 0.5), top]; }
          x += w + gap; }
        g.fillRect(0, R2(hz + H * 0.02), WW, H);
        if (this.dome) { const [dx, dy] = this.dome, r = Math.max(3, R2(H * 0.016)); g.fillRect(dx - r, dy - r, r * 2 + 1, r); pdisc(dx, dy - r, r, null); g.fillStyle = '#0B0E2A'; }
        this.mesa = c; }
      { const [c, g] = mk(); // valley floor, rail track (the array's transporter rail), cable trench
        const fy = R2(H * 0.63); this.floorY = fy;
        g.fillStyle = '#0B0E2A'; g.fillRect(0, fy, WW, H);
        g.fillStyle = '#22265A'; g.fillRect(0, fy, WW, 1); g.fillRect(0, fy + 3, WW, 1);
        g.fillStyle = '#161A42'; for (let x = 0; x < WW; x += 5) g.fillRect(x, fy + 1, 2, 2);
        this.floor = c; }
      { const [c, g] = mk(); // foreground: rocks and yucca stalks, only at the sides
        g.fillStyle = '#05061A'; const base = R2(H * 0.73);
        for (const side of [0, 1]) { let x = side ? WW * 0.78 : -10; const end = side ? WW + 10 : WW * 0.24;
          while (x < end) { const w = R2((14 + R() * 40) * U * 2), h = R2((4 + R() * 14) * U * 2);
            g.beginPath(); g.moveTo(x, H); g.lineTo(x + w * 0.2, base - h); g.lineTo(x + w * 0.7, base - h * 0.8); g.lineTo(x + w, H); g.fill(); x += w * 0.8; }
          for (let i = 0; i < 3; i++) { const yx = R2(side ? WW * (0.82 + R() * 0.14) : WW * (0.02 + R() * 0.16)), yh = R2(H * (0.05 + R() * 0.05));
            g.fillRect(yx, base - yh, 1, yh); for (let k = 0; k < 6; k++) { const ly = base - R2(yh * (0.55 + k * 0.07)); g.fillRect(yx - 2 - (k & 1), ly, 2, 1); g.fillRect(yx + 1, ly + 1, 2 + (k & 1), 1); } } }
        g.fillRect(0, base, WW, H);
        for (let i = 0; i < 260; i++) { const y = base + 3 + Math.pow(R(), 1.6) * (H - base - 3); g.fillStyle = R() < 0.5 ? '#0B0E2A' : '#161A42'; g.fillRect(R2(R() * WW), R2(y), R2(2 + R() * 4 * (y - base) / H * 6), 1); } // scrub on the near ground
        this.fore = c; }
      // the array: big dishes at the sides (they show around the reading panel), small ones far off in the middle
      // [x, base, radius] as fractions of W/H: big dishes at the edges and one in the centre, the array between
      const D = [[0.05, 0.725, 0.10], [0.16, 0.67, 0.055], [0.30, 0.64, 0.03], [0.40, 0.63, 0.022], [0.51, 0.67, 0.075], [0.62, 0.63, 0.022], [0.72, 0.642, 0.032], [0.84, 0.675, 0.055], [0.955, 0.725, 0.10]];
      this.dishes = D.map(([fx, fb, fr], i) => ({ x: R2(W * fx), base: R2(H * fb), R: Math.max(4, H * fr), k: 14 + fr * 220, a: (R() - 0.5) * 0.6, nod: 0, thr: 0, ph: R() * 6.28 }));
      const order = this.dishes.map((d, i) => i).sort((a, b) => Math.abs(this.dishes[b].x - W / 2) - Math.abs(this.dishes[a].x - W / 2)); // outer (visible) dishes lock first
      order.forEach((di, n) => { this.dishes[di].thr = (n + 0.5) / order.length * 0.97; });
      this.bld = { x: R2(W * 0.225), y: R2(H * 0.635), w: Math.max(14, R2(W * 0.05)), h: Math.max(8, R2(H * 0.045)) };
      this.windows = []; for (let i = 0; i < 6; i++) this.windows.push({ th: (i + R() * 0.8) / 6.5, on: 0, wake: 0 });
      this.src = { x: W * 0.5, y: H * 0.2 }; this.rings = []; this.ringT = 0; this.pulses = []; this.pulseT = 0;
      this.meteor = { t: -1, next: 8 }; this.car = { x: -0.2, next: 12, on: false };
    },
    // ---- reactions ----
    setProgress(f) { this.lockTarget = clamp(f, 0, 1); this.litTarget = this.base + (1 - this.base) * 0.8 * clamp(f, 0, 1); kick(); },
    celebrate() { this.wave = 0; this.lockTarget = 1; this.litTarget = 1; FX.win = 1; for (const d of this.dishes) d.nod = 1; kick(); },
    wake(fx) { if (!this.dishes) return; let best = null, bd = 1e9; for (const d of this.dishes) { const dd = Math.abs(d.x - fx * W); if (dd < bd) { bd = dd; best = d; } }
      if (best) best.nod = 1; this.windows[Math.floor(Math.random() * this.windows.length)].wake = 1; kick(); },
    startle() { this.flicker = 1; FX.pulse = 1; kick(); },
    blackout() { this.blackTarget = 0.85; this.lockTarget = 0; this.litTarget = 0; this.stowTarget = 1; FX.lossT = 1; kick(); },
    busy() { return Math.abs(this.lock - this.lockTarget) > 0.002 || Math.abs(this.lit - this.litTarget) > 0.002 || Math.abs(this.black - this.blackTarget) > 0.002 ||
      Math.abs(this.stow - this.stowTarget) > 0.002 || this.wave >= 0 || this.dishes.some(d => d.nod > 0 || Math.abs(d.a - this.aim(d)) > 0.01); },
    hub(d) { const [ox, oy] = this.par(d.k); return [d.x + ox, d.base + oy - d.R * 1.15]; },
    aim(d) { const [hx, hy] = this.hub(d); const a = Math.atan2(this.src.x - hx, hy - this.src.y); return lerp(clamp(a, -1.2, 1.2), 0, this.stow); },
    update(dt) {
      this.dt = dt; this.t += dt;
      const k = Math.min(1, dt * 1.5);
      this.lit += (this.litTarget - this.lit) * k; this.lock += (this.lockTarget - this.lock) * k; this.stow += (this.stowTarget - this.stow) * Math.min(1, dt * 0.8);
      this.black += clamp(this.blackTarget - this.black, -dt * 0.8, dt * 1.4);
      this.flicker = Math.max(0, this.flicker - dt * 2.2);
      if (this.wave >= 0) { this.wave += dt * 0.5; if (this.wave > 1.4) this.wave = -1; }
      this.px += (this.tpx - this.px) * Math.min(1, dt * 2); this.py += (this.tpy - this.py) * Math.min(1, dt * 2);
      // the radio source: drifts slowly across the sky; the pointer pulls it
      const tx = W * (0.5 + 0.22 * Math.sin(this.t * 0.021) + this.px * 0.75), ty = H * (0.2 + 0.04 * Math.sin(this.t * 0.033) + this.py * 0.1);
      const sk = still ? 1 : Math.min(1, dt * 0.6); this.src.x += (tx - this.src.x) * sk; this.src.y += (ty - this.src.y) * sk;
      // dishes slew like machines: rate-limited, a little lag each
      for (const d of this.dishes) { const want = this.aim(d) + Math.sin(d.nod * 9) * 0.12 * d.nod; const maxv = 0.35 * dt;
        d.a = still ? want : d.a + clamp(want - d.a, -maxv, maxv); d.nod = Math.max(0, d.nod - dt * 1.2); }
      for (const w of this.windows) w.wake = Math.max(0, w.wake - dt * 0.4);
      if (still) return;
      // signal rings from the source while anything is locked
      this.ringT -= dt; if (this.ringT <= 0 && this.lock > 0.02 && this.stow < 0.5) { this.ringT = 3.2; this.rings.push({ r: 0, a: 1 }); }
      for (let i = this.rings.length - 1; i >= 0; i--) { const r = this.rings[i]; r.r += dt * H * 0.04; r.a -= dt * 0.35; if (r.a <= 0) this.rings.splice(i, 1); }
      // data pulses along the cable from locked dishes to the control building
      this.pulseT -= dt; if (this.pulseT <= 0) { this.pulseT = 0.35;
        const locked = this.dishes.filter(d => this.lock >= d.thr && this.stow < 0.5); if (locked.length) { const d = locked[Math.floor(Math.random() * locked.length)]; this.pulses.push({ x: d.x, to: this.bld.x + this.bld.w / 2 }); } }
      for (let i = this.pulses.length - 1; i >= 0; i--) { const p = this.pulses[i]; const dir = Math.sign(p.to - p.x); p.x += dir * dt * W * 0.09; if (Math.sign(p.to - p.x) !== dir) this.pulses.splice(i, 1); }
      const m = this.meteor; if (m.t >= 0) { m.t += dt; if (m.t > 0.7) { m.t = -1; m.next = 14 + Math.random() * 20; } } else { m.next -= dt; if (m.next <= 0) { m.t = 0; m.x = W * (0.1 + Math.random() * 0.8); m.y = H * (0.04 + Math.random() * 0.2); m.dx = (Math.random() < 0.5 ? -1 : 1); } }
      const c = this.car; if (c.on) { c.x += dt * 0.025; if (c.x > 1.15) { c.on = false; c.next = 25 + Math.random() * 25; } } else { c.next -= dt; if (c.next <= 0) { c.on = true; c.x = -0.15; } }
    },
    drawDish(d, warm) {
      const [hx, hy] = this.hub(d); const Rr = d.R, base = hy + Rr * 1.15; const a = d.a;
      const far = d.R < H * 0.04, body = far ? '#34336E' : d.R < H * 0.07 ? '#161A42' : '#0B0E2A', face = far ? '#5B5A9E' : d.R < H * 0.07 ? '#34336E' : '#22265A';
      ctx.fillStyle = body; // pedestal and yoke
      ctx.beginPath(); ctx.moveTo(hx - Rr * 0.30, base); ctx.lineTo(hx - Rr * 0.10, hy); ctx.lineTo(hx + Rr * 0.10, hy); ctx.lineTo(hx + Rr * 0.30, base); ctx.fill();
      ctx.fillRect(R2(hx - Rr * 0.38), R2(base - 1), R2(Rr * 0.76), 2);
      const dx = Math.sin(a), dy = -Math.cos(a), qx = Math.cos(a), qy = Math.sin(a); // pointing dir and rim axis
      const cx = hx + dx * Rr * 0.12, cy = hy + dy * Rr * 0.12;
      ctx.beginPath(); for (let i = 0; i <= 18; i++) { const t = Math.PI * i / 18; ctx.lineTo(cx + qx * Rr * Math.cos(t) - dx * Rr * 0.42 * Math.sin(t), cy + qy * Rr * Math.cos(t) - dy * Rr * 0.42 * Math.sin(t)); } ctx.fill(); // the bowl
      ctx.fillStyle = face; ctx.beginPath(); for (let i = 0; i <= 24; i++) { const t = Math.PI * 2 * i / 24; ctx.lineTo(cx + qx * Rr * Math.cos(t) + dx * Rr * 0.13 * Math.sin(t), cy + qy * Rr * Math.cos(t) + dy * Rr * 0.13 * Math.sin(t)); } ctx.fill(); // the dish face
      ctx.fillStyle = far ? '#8A85C8' : '#5B5A9E'; // moonlit rim on the moon side (the moon is to the left)
      for (let i = 0; i <= 8; i++) { const t = Math.PI * (0.55 + i / 16); ctx.fillRect(R2(cx + qx * Rr * Math.cos(t) - dx * Rr * 0.13 * Math.sin(t)), R2(cy + qy * Rr * Math.cos(t) - dy * Rr * 0.13 * Math.sin(t)), 1, 1); }
      const fx = cx + dx * Rr * 0.78, fy = cy + dy * Rr * 0.78; // feed legs and the receiver
      ctx.strokeStyle = body; ctx.lineWidth = 1; ctx.beginPath();
      for (const s of [-0.9, 0.9]) { ctx.moveTo(cx + qx * Rr * s, cy + qy * Rr * s); ctx.lineTo(fx, fy); } ctx.stroke();
      const on = this.lock >= d.thr && this.stow < 0.5;
      const led = Math.max(1, R2(Rr * 0.09));
      if (on) { ctx.fillStyle = `rgba(255,179,71,${0.9 * warm})`; ctx.fillRect(R2(fx) - led, R2(fy) - led, led * 2, led * 2); ctx.fillStyle = `rgba(255,241,214,${warm})`; ctx.fillRect(R2(fx) - (led > 1 ? 1 : 0), R2(fy) - (led > 1 ? 1 : 0), Math.max(1, led), Math.max(1, led)); }
      else { ctx.fillStyle = (d.nod > 0.3 && Math.sin(d.nod * 30) > 0) ? '#C9C3F0' : '#34336E'; ctx.fillRect(R2(fx) - led, R2(fy) - led, led * 2, led * 2); }
      return [fx, fy, on];
    },
    draw() {
      const t = this.t, dim = 1 - this.black, gl = GLX.ok, warm = 1 - this.black * 0.8;
      ctx.clearRect(0, 0, W, H);
      let [ox, oy] = this.par(6);
      if (!gl) { ctx.drawImage(this.sky, R2(ox), R2(oy)); const sp = this.skyParams(); pdisc(R2(sp.mx + ox + W * 0.03), R2(sp.my + oy), R2(sp.mr), P.lilac); ctx.fillStyle = '#0B0E2A'; pdisc(R2(sp.mx + ox + W * 0.03 + sp.mr * 0.45), R2(sp.my + oy - sp.mr * 0.18), R2(sp.mr * 0.92), null); }
      const m = this.meteor; if (m.t >= 0) { const k = m.t / 0.7, x = m.x + m.dx * k * W * 0.15 + ox, y = m.y + k * H * 0.1 + oy;
        ctx.strokeStyle = `rgba(242,238,255,${0.9 * (1 - k)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - m.dx * 50 * U, y - 34 * U); ctx.lineTo(x, y); ctx.stroke(); }
      // the radio source: a pulsing point; rings when the array is listening; a big ring when a post is finished
      const sx = R2(this.src.x), sy = R2(this.src.y), sOn = (1 - this.stow) * dim;
      if (sOn > 0.05) { const p = still ? 1 : 0.6 + 0.4 * Math.sin(t * 3.1); const col = this.lock > 0.98 ? '255,241,214' : '242,238,255';
        ctx.fillStyle = `rgba(${col},${p * sOn})`; ctx.fillRect(sx - 1, sy, 3, 1); ctx.fillRect(sx, sy - 1, 1, 3);
        ctx.fillStyle = `rgba(201,195,240,${0.35 * p * sOn})`; ctx.fillRect(sx - 3, sy, 1, 1); ctx.fillRect(sx + 3, sy, 1, 1); ctx.fillRect(sx, sy - 3, 1, 1); ctx.fillRect(sx, sy + 3, 1, 1); }
      const ring = (r, a, col) => { ctx.fillStyle = col.replace('A', a.toFixed(3)); const n = Math.max(12, Math.floor(r * 0.7)); for (let i = 0; i < n; i++) { if (i % 3 === 2) continue; const th = i / n * Math.PI * 2; ctx.fillRect(R2(sx + Math.cos(th) * r), R2(sy + Math.sin(th) * r * 0.9), 1, 1); } };
      for (const r of this.rings) ring(r.r, r.a * 0.5 * sOn, this.lock > 0.98 ? 'rgba(255,208,138,A)' : 'rgba(201,195,240,A)');
      if (this.wave >= 0) { const w = this.wave; ring(w * W * 0.6, (1 - w / 1.4) * 0.9, 'rgba(255,179,71,A)'); ring(w * W * 0.45, (1 - w / 1.4) * 0.6, 'rgba(255,241,214,A)'); }
      [ox, oy] = this.par(10); ctx.drawImage(this.far, R2(ox), R2(oy));
      [ox, oy] = this.par(16); ctx.drawImage(this.mesa, R2(ox), R2(oy));
      if (this.dome) { const r = Math.max(3, R2(H * 0.016)); const slit = this.lock > 0.5 && this.stow < 0.5; ctx.fillStyle = slit ? `rgba(255,208,138,${0.85 * warm})` : '#22265A'; ctx.fillRect(R2(this.dome[0] + ox), R2(this.dome[1] + oy - r * 2 + 1), 1, r + 1); }
      const sorted = this.dishes.slice().sort((a, b) => a.R - b.R);
      const feeds = [];
      for (const d of sorted) { if (d.R >= H * 0.04) continue; feeds.push(this.drawDish(d, warm)); }
      [ox, oy] = this.par(26); ctx.drawImage(this.floor, R2(ox), R2(oy));
      const fy = this.floorY + R2(oy) + 2;
      const c = this.car; if (c.on) { const cx = R2(c.x * W + ox); ctx.fillStyle = '#05061A'; ctx.fillRect(cx - 6, fy - 4, 9, 3); ctx.fillRect(cx - 4, fy - 6, 5, 2); ctx.fillStyle = `rgba(255,241,214,${0.9 * warm})`; ctx.fillRect(cx + 3, fy - 3, 1, 1);
        ctx.fillStyle = `rgba(255,241,214,${0.12 * warm})`; ctx.fillRect(cx + 4, fy - 4, R2(W * 0.04), 3); }
      for (const p of this.pulses) { ctx.fillStyle = `rgba(255,179,71,${0.85 * warm})`; ctx.fillRect(R2(p.x + ox), fy, 2, 1); }
      // control building with lit windows and a tower beacon
      const b = this.bld, bx = R2(b.x + ox), by = R2(b.y + oy);
      ctx.fillStyle = '#05061A'; ctx.fillRect(bx, by - b.h, b.w, b.h); ctx.fillRect(bx + 2, by - b.h - 2, b.w - 4, 2);
      ctx.fillRect(bx + b.w - 4, R2(by - b.h - H * 0.07), 1, R2(H * 0.07)); ctx.fillRect(bx + b.w - 6, R2(by - b.h - H * 0.05), 5, 1);
      const bl = still ? 1 : (Math.sin(t * 2.0) > 0.7 ? 1 : 0.15); ctx.fillStyle = `rgba(255,179,71,${bl * warm})`; ctx.fillRect(bx + b.w - 4, R2(by - b.h - H * 0.07) - 1, 1, 2);
      const fl = this.flicker > 0 ? (Math.sin(t * 60) > 0 ? 0.35 : 1) : 1, kk = still ? 1 : 1 - Math.exp(-this.dt * 3);
      const ww = Math.max(2, R2(b.w / 9)), wy = by - R2(b.h * 0.6);
      this.windows.forEach((w, i) => { const want = (w.th < this.lit || w.wake > 0.05) ? 1 : 0; w.on += (want - w.on) * kk; const a = Math.min(1, w.on * fl * dim);
        ctx.fillStyle = a < 0.05 ? '#161A42' : `rgba(255,179,71,${a})`; ctx.fillRect(bx + 2 + i * (ww + R2(ww * 0.45)), wy, ww, Math.max(2, R2(b.h * 0.25))); });
      for (const d of sorted) { if (d.R < H * 0.04) continue; feeds.push(this.drawDish(d, warm)); }
      // the signal reaching each locked dish: a dotted wave falling from the source
      if (sOn > 0.05) for (const [fx, fyy, on] of feeds) { if (!on) continue;
        const L = Math.hypot(fx - sx, fyy - sy), nx = (fx - sx) / L, ny = (fyy - sy) / L; const n = Math.floor(L / 7);
        for (let i = 1; i < n; i++) { const s = i / n; const ph = (s * L - t * 26) * 0.35; const off = Math.sin(ph) * 1.5;
          const a = (0.15 + 0.35 * Math.max(0, Math.sin(ph * 0.25))) * sOn * (still ? 0.6 : 1);
          ctx.fillStyle = `rgba(255,208,138,${a})`; ctx.fillRect(R2(sx + nx * s * L - ny * off), R2(sy + ny * s * L + nx * off), 1, 1); } }
      [ox, oy] = this.par(40); ctx.drawImage(this.fore, R2(ox), R2(oy));
      if (this.black > 0) { ctx.fillStyle = `rgba(5,6,26,${this.black * 0.45})`; ctx.fillRect(0, 0, W, H); }
    },
  };
  City.id = 0;
  City.busy = function () { return Math.abs(this.lit - this.litTarget) > 0.002 || Math.abs(this.black - this.blackTarget) > 0.002 || this.wave >= 0 || this.windows.some(w => w.wake > 0); };
  const Scene = qs.get('scene') === 'city' ? City : Valley;

  // ---------- Loop ----------
  const still = reduce;
  let running = false, raf = 0, last = 0, acc = 0, idle = 0, enabled = false, T = 0;
  const FRAME = 1 / 30; // a background does not need 60 fps
  function resize() {
    S = Math.max(2, Math.floor(innerHeight / 340));
    W = Math.ceil(innerWidth / S); H = Math.ceil(innerHeight / S); U = H / 800;
    src.width = W; src.height = H; ctx.imageSmoothingEnabled = false;
    Scene.build();
    if (GLX.ok) GLX.resize();
    kick();
  }
  function frame(now) {
    raf = 0; if (!running) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now; acc += dt;
    if (acc >= FRAME) {
      const step = Math.min(acc, 0.1); acc = 0;
      if (!still) T += step;
      FX.pulse = Math.max(0, FX.pulse - step * 3); FX.win = Math.max(0, FX.win - step * 0.7);
      FX.loss = FX.lossT > 0 ? Math.min(1, FX.loss + step * 1.5) : Math.max(0, FX.loss - step * 3);
      Scene.update(step); Scene.draw();
      if (GLX.ok) GLX.render(T);
      // reduced motion: stop drawing once everything has settled
      if (still) { const busy = Scene.busy() || FX.win > 0 || FX.pulse > 0;
        idle = busy ? 0 : idle + 1; if (idle > 3) { running = false; return; } }
    }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!enabled || document.hidden) return; idle = 0; if (!running) { running = true; last = 0; } if (!raf) raf = requestAnimationFrame(frame); }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  function fallback() { if (glc.parentNode) glc.remove(); if (enabled && !src.parentNode) document.body.prepend(src); kick(); }

  let inited = false;
  function enable() {
    if (enabled) return; enabled = true;
    if (!inited) { inited = true;
      if (!GLX.init()) GLX.ok = false;
      addEventListener('resize', resize);
      document.addEventListener('visibilitychange', () => document.hidden ? stop() : kick());
      addEventListener('pointermove', e => { Scene.tpx = e.clientX / innerWidth - 0.5; if (!still) kick(); }, { passive: true });
      resize();
    }
    document.body.prepend(GLX.ok ? glc : src);
    html.classList.add('crt-on');
    kick();
  }
  function disable() { enabled = false; stop(); glc.remove(); src.remove(); html.classList.remove('crt-on'); }

  window.HZCity = {
    enable, disable,
    get enabled() { return enabled; },
    setProgress: (f) => Scene.setProgress(f),
    scroll: (f) => { Scene.tpy = f - 0.5; if (!still) kick(); },
    celebrate: () => Scene.celebrate(),
    wake: (fx) => Scene.wake(fx),
    startle: () => Scene.startle(),
    blackout: () => Scene.blackout(),
  };
})();
