/** The look: heather hills, old bark and ginkgo gold, by day and by night. */

/** Shared by everything. Program<> reads these declarations for its types. */
export const WORLD = `
uniform mat4 uCamera; uniform mat4 uSunView; uniform vec3 uEye; uniform vec3 uSun; uniform float uNight;
uniform float uTime; uniform float uGrow; uniform float uShed; uniform float uWind; uniform float uFocus;
uniform vec3 uCenter; uniform float uRadius; uniform float uAge; uniform float uTall; uniform float uDepthOnly; uniform sampler2DShadow uShadows;
`;
export const SKY = `${WORLD} uniform mat4 uUnproject; uniform float uPixels;` as const;
export const LEAF = `${WORLD} uniform float uMode;` as const;

const NOISE = `
float hash(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+17.; a*=.5; } return s; }
`;

const AIR = `
const float LOW=.30; // the disc sits lower than its light, so it can share the picture
const vec3 DAY_LOW=vec3(.60,.475,.40), DAY_MID=vec3(.405,.365,.42), DAY_HIGH=vec3(.205,.195,.265);
const vec3 NIGHT_LOW=vec3(.075,.062,.105), NIGHT_MID=vec3(.032,.029,.056), NIGHT_HIGH=vec3(.010,.010,.022);
vec3 air(vec3 d){
  float h=clamp(d.y,0.,1.);
  vec3 day=mix(mix(DAY_LOW,DAY_MID,smoothstep(0.,.26,h)),DAY_HIGH,smoothstep(.16,.85,h));
  vec3 night=mix(mix(NIGHT_LOW,NIGHT_MID,smoothstep(0.,.3,h)),NIGHT_HIGH,smoothstep(.2,.9,h));
  float s=max(dot(d,normalize(uSun*vec3(1.,LOW,1.))),0.);
  day+=vec3(.55,.33,.12)*pow(s,6.)*.55+vec3(.9,.7,.4)*pow(s,60.)*.35;
  night+=vec3(.10,.11,.17)*pow(s,8.)*.5+vec3(.3,.32,.4)*pow(s,90.)*.25;
  return mix(day,night,uNight);
}
vec3 finish(vec3 c){ c=max(c,0.); c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return pow(clamp(c,0.,1.),vec3(1./2.2)); }
vec3 haze(vec3 c,vec3 p,float amount){
  // the air is clear as far as the tree, then thickens
  vec3 d=p-uEye; float far=length(d); vec3 to=d/far; far=max(0.,far-length(uEye-uCenter)*.92);
  return mix(c,air(normalize(vec3(to.x,.02,to.z)))*mix(.80,1.,uNight),1.-exp(-pow(far*amount,1.35)));
}
float lit(vec3 p){
  vec4 q=uSunView*vec4(p,1.); vec3 s=q.xyz/q.w*.5+.5;
  if(s.x<.01||s.x>.99||s.y<.01||s.y>.99||s.z>1.) return 1.;
  float sum=0.; float o=.0009;
  sum+=texture(uShadows,vec3(s.xy+vec2(-o,-o*.4),s.z-.0012)); sum+=texture(uShadows,vec3(s.xy+vec2(o*.4,-o),s.z-.0012));
  sum+=texture(uShadows,vec3(s.xy+vec2(o,o*.4),s.z-.0012)); sum+=texture(uShadows,vec3(s.xy+vec2(-o*.4,o),s.z-.0012));
  return sum*.25;
}
vec3 sunlight(){ return mix(vec3(2.6,2.0,1.36),vec3(.62,.68,.92),uNight); }
vec3 skylight(vec3 n){
  float up=n.y*.5+.5;
  return mix(mix(vec3(.30,.235,.20),vec3(.52,.50,.60),up),mix(vec3(.050,.043,.060),vec3(.115,.117,.185),up),uNight);
}
`;

const WIND = `
vec3 wind(vec3 p){
  // tall trees sway slowly, saplings quickly
  float high=smoothstep(.08,1.,p.y/uTall), quick=mix(1.7,1.,uAge);
  float gust=sin(uTime*.62*quick+p.x*.22+p.z*.17)*.62+sin(uTime*1.27*quick+p.z*.45-p.x*.1)*.38;
  return p+vec3(.17,-.03,.11)*high*gust*uWind*mix(.45,1.1,uAge);
}
float grown(float birth,float span){ return smoothstep(birth,birth+span,uGrow); }
`;

export const mound = (radius: number): number => 0.42 * Math.exp((-radius * radius) / 14);

// ---------------------------------------------------------------- sky and far hills

export const SKY_VERTEX = `
in vec2 aCorner; out vec3 vRay;
void main(){ gl_Position=vec4(aCorner,.99999,1.); vec4 p=uUnproject*vec4(aCorner,1.,1.); vRay=p.xyz/p.w-uEye; }
`;
export const SKY_FRAGMENT = `${NOISE}${AIR}
in vec3 vRay; out vec4 color;
void main(){
  vec3 d=normalize(vRay); vec3 c=air(d);
  float around=atan(d.x,d.z), h=d.y/length(d.xz);
  // stars and moon
  if(uNight>.01&&d.y>0.){
    vec2 cell=vec2(around*42.,asin(d.y)*46.); vec2 id=floor(cell); float r=hash(id);
    vec2 off=fract(cell)-.5-(vec2(hash(id+7.),hash(id+13.))-.5)*.7;
    float star=step(.80,r)*smoothstep(.055*r,0.,length(off))*smoothstep(.05,.4,d.y);
    c+=star*vec3(.75,.78,.95)*uNight*(.35+.65*hash(id+3.));
    float moon=dot(d,normalize(uSun*vec3(1.,LOW,1.))); float disc=smoothstep(.99930,.99942,moon);
    c=mix(c,vec3(.82,.80,.74)*(.72+.28*noise(d.xy*70.)),disc*uNight);
  } else if(uNight<.99){
    float sun=smoothstep(.9988,.9993,dot(d,normalize(uSun*vec3(1.,LOW,1.)))); c+=sun*vec3(1.2,1.,.7)*(1.-uNight);
  }
  // thin high cloud
  float veil=fbm(normalize(d.xz)*2.1+vec2(uTime*.004,h*9.)); c=mix(c,c*1.13+mix(.035,.003,uNight),smoothstep(.5,.85,veil)*smoothstep(.04,.3,h));
  // four ridges of heather, each nearer one darker and less hazy
  for(int i=0;i<4;i++){
    float k=float(i);
    // sampled around a circle, so the hills join up behind you
    vec2 ring=normalize(d.xz)*(1.5+k*.9)+k*9.3;
    float base=.098-k*.025+(fbm(ring)-.5)*(.13-k*.014);
    float woods=smoothstep(.42,.6,noise(ring*4.3+2.));
    float ridge=base+woods*(.0022+k*.0016)*(.5+fbm(ring*62.));
    float edge=smoothstep(-uPixels,uPixels,ridge-h);
    vec3 day=mix(vec3(.345,.300,.365),vec3(.118,.088,.112),k/3.);
    vec3 night=mix(vec3(.046,.040,.070),vec3(.016,.014,.024),k/3.);
    vec3 body=mix(day,night,uNight);
    float mist=smoothstep(-.01,.085,base-h); body=mix(body,air(normalize(vec3(d.x,.02,d.z)))*mix(.8,1.,uNight),mist*(.66-k*.06));
    c=mix(c,body,edge);
  }
  color=vec4(finish(c),1.);
}
`;

// ---------------------------------------------------------------- ground

export const GROUND_VERTEX = `
in vec3 aPosition; out vec3 vWorld;
void main(){ vWorld=aPosition; gl_Position=uCamera*vec4(aPosition,1.); }
`;
export const GROUND_FRAGMENT = `${NOISE}${AIR}
in vec3 vWorld; out vec4 color;
void main(){
  float r=length(vWorld.xz);
  float away=length(uEye-vWorld); float clear=smoothstep(95.,18.,away);
  float rough=fbm(vWorld.xz*1.3), fine=mix(.47,fbm(vWorld.xz*7.),clear);
  vec3 soil=mix(vec3(.105,.080,.066),vec3(.165,.135,.085),rough);
  vec3 grass=mix(vec3(.085,.098,.042),vec3(.175,.158,.068),fine);
  vec3 c=mix(soil,grass,smoothstep(.36,.62,rough+.22*smoothstep(2.,11.,r)));
  // heather in drifts further out
  float drift=smoothstep(.46,.74,fbm(vWorld.xz*.19+40.)+(fine-.5)*.35)*smoothstep(6.,20.,r);
  c=mix(c,mix(vec3(.135,.085,.115),vec3(.235,.165,.205),fine),drift*.7);
  // gold litter under the crown
  float litter=smoothstep(.34,.62,fine*.62+noise(vWorld.xz*19.)*.4)*smoothstep(uRadius*1.05,uRadius*.25,r);
  c=mix(c,mix(vec3(.50,.31,.045),vec3(.66,.44,.07),noise(vWorld.xz*31.)),litter*.72*mix(.25,1.,uGrow)*smoothstep(.1,.7,uAge));
  vec3 n=normalize(vec3(-dFdx(fine)*.0,1.,0.)+vec3((noise(vWorld.xz*9.)-.5)*.5,0.,(noise(vWorld.xz*9.+50.)-.5)*.5));
  float shade=lit(vWorld);
  float under=mix(1.,smoothstep(0.,uRadius*1.1,r)*.6+.4,uGrow);
  c*=sunlight()*max(dot(n,uSun),0.)*shade+skylight(n)*under;
  color=vec4(finish(haze(c,vWorld,.020)),1.);
}
`;

// ---------------------------------------------------------------- wood

export const WOOD_VERTEX = `${WIND}
in vec3 aPosition; in vec3 aNormal; in vec2 aBark; in vec4 aLife; in vec4 aState;
out vec3 vWorld; out vec3 vNormal; out vec2 vBark; out vec4 vLife; out float vState;
void main(){
  // aLife: birth, radius here, bark ridges around, kind of wood
  // wood appears from the ground up, then goes on thickening until the end
  float g=grown(aLife.x,.07)*mix(.34,1.,smoothstep(aLife.x,min(1.,aLife.x+.62),uGrow));
  vec3 p=aPosition-aNormal*aLife.y*(1.-g);
  p=wind(p);
  vWorld=p; vNormal=aNormal; vBark=aBark; vLife=aLife; vState=aState.x*255.;
  gl_Position=(uDepthOnly>.5?uSunView:uCamera)*vec4(p,1.);
}
`;
export const WOOD_FRAGMENT = `${NOISE}${AIR}
in vec3 vWorld; in vec3 vNormal; in vec2 vBark; in vec4 vLife; in float vState; out vec4 color;
float around(vec2 p,float n){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=mod(i.x,n),b=mod(i.x+1.,n);
  return mix(mix(hash(vec2(a,i.y)),hash(vec2(b,i.y)),f.x),mix(hash(vec2(a,i.y+1.)),hash(vec2(b,i.y+1.)),f.x),f.y); }
float bark(vec2 b,float n){
  float bend=(around(vec2(b.x*3.,b.y*.9),3.)-.5)*1.7+(around(vec2(b.x*n,b.y*2.6),n)-.5)*.8;
  float x=b.x*n+bend; float y=b.y*1.5;
  float plate=around(vec2(x,y),n)*.62+around(vec2(x*2.+3.,y*2.6),n*2.)*.38;
  float crack=1.-abs(around(vec2(x+5.,y*.75),n)*2.-1.);
  return smoothstep(.2,.92,plate*.75+(1.-crack*crack)*.45);
}
void main(){
  if(uDepthOnly>.5){ color=vec4(1.); return; }
  vec3 n=normalize(vNormal); vec3 view=normalize(uEye-vWorld);
  float ridges=vLife.z, thick=vLife.y, kind=vLife.w;
  float h=bark(vBark,ridges);
  float strength=smoothstep(.02,.22,thick);
  // slope of the bark, measured across it and along it
  vec3 px=dFdx(vWorld),py=dFdy(vWorld); vec2 bx=dFdx(vBark),by=dFdy(vBark);
  vec3 along=normalize((px*by.x-py*bx.x)*(bx.y*by.x-by.y*bx.x)+vec3(1e-6)); vec3 across=normalize(cross(along,n));
  if(dot(across,(px*by.y-py*bx.y)*(bx.x*by.y-by.x*bx.y))<0.) across=-across;
  float step1=.11/ridges,step2=.05;
  float hx=bark(vBark+vec2(step1,0.),ridges)-h, hy=bark(vBark+vec2(0.,step2),ridges)-h;
  n=normalize(n-(across*hx*2.1+along*hy*.8)*strength);
  vec3 deep=mix(vec3(.12,.092,.074),vec3(.052,.038,.033),uAge), ridge=mix(vec3(.27,.215,.175),vec3(.215,.170,.150),uAge);
  vec3 c=mix(deep,ridge,mix(.55,h,strength));
  c*=mix(.82,1.18,around(vec2(vBark.x*ridges*4.,vBark.y*9.),ridges*4.));
  // lichen on the open side, moss near the ground and on top of limbs
  float patchy=fbm(vWorld.xz*1.9+vWorld.y*1.4);
  c=mix(c,vec3(.36,.355,.30)*(.6+.6*h),smoothstep(.60,.74,patchy)*.42*strength*smoothstep(.45,.9,uAge));
  float moss=smoothstep(.35,.95,vNormal.y*.7+patchy*.75)*strength+smoothstep(1.9,.1,vWorld.y)*smoothstep(.36,.62,patchy)*.75;
  c=mix(c,mix(vec3(.060,.075,.022),vec3(.165,.185,.055),h),clamp(moss,0.,.8)*smoothstep(.4,.9,uAge));
  if(kind>.5&&kind<1.5) c=mix(vec3(.46,.43,.40),vec3(.72,.68,.63),h);            // dead: bleached
  if(kind>1.5&&kind<2.5) c=mix(vec3(.45,.30,.17),vec3(.70,.52,.33),.5+.5*sin(vBark.x*0.+thick*180.)); // fresh cut face
  if(kind>3.5) c=mix(vec3(.30,.20,.115),vec3(.46,.33,.20),around(vec2(vBark.x*9.,vBark.y*3.),9.)); // the stake
  float shade=lit(vWorld+vNormal*(.04+thick*.12))*smoothstep(.04,.34,dot(vNormal,uSun));
  float cave=mix(1.,.30+.70*h,strength);
  float inside=kind>.5&&kind<1.5?1.:mix(.45,1.,smoothstep(.1,.95,length((vWorld-uCenter)/uRadius)))*mix(1.,.62,smoothstep(.5,0.,vWorld.y));
  float facing=dot(n,uSun);
  vec3 light=sunlight()*max(facing,0.)*shade+skylight(n)*cave*inside;
  float rim=pow(1.-max(dot(vNormal,view),0.),3.)*max(dot(-view,uSun)*.5+.5,0.);
  light+=sunlight()*rim*.22*shade;
  c*=light;
  float dim=step(.5,vState)*step(vState,1.5)*uFocus, glow=step(1.5,vState)*uFocus;
  c=mix(c,vec3(dot(c,vec3(.33)))*.42,dim*.75);
  c+=glow*(mix(vec3(.25,.148,.022),vec3(.24,.145,.025),uNight)*(.35+.65*h)+vec3(.8,.52,.1)*rim*.6);
  color=vec4(finish(haze(c,vWorld,.0125)),1.);
}
`;

// ---------------------------------------------------------------- leaves

export const LEAF_VERTEX = `${WIND}
in vec3 aPoint; in vec4 aPlace; in vec4 aStem; in vec4 aFace; in vec4 aTint;
out vec3 vWorld; out vec3 vNormal; out vec2 vLeaf; out vec3 vTint; out float vState; out float vSeed;
void main(){
  // aPlace: position, birth. aStem: direction, size. aFace: which way it faces, seed. aTint: color, state
  float seed=aFace.w, state=floor(aTint.w*255.+.5);
  float size=aStem.w; vec3 at=aPlace.xyz; vec3 up=normalize(aStem.xyz), face=normalize(aFace.xyz);
  float open=1.;
  if(uMode<.5){
    open=grown(aPlace.w,.10); open*=1.+.35*sin(open*3.1416);
    at=wind(at);
    if(state>1.5) open*=1.+.26*uFocus;
    else if(state>.5) open*=1.-.18*uFocus;
  } else if(uMode>1.5&&uMode<2.5){
    // a few leaves always on their way down
    float t=fract(uTime*(.028+.02*seed)+seed*7.); at.y=mix(aPlace.y,.1,t);
    at.x+=sin(uTime*.9+seed*40.)*.7+t*2.2; at.z+=cos(uTime*.7+seed*60.)*.6; open=uGrow*smoothstep(0.,.05,t)*smoothstep(1.,.96,t);
  } else open=smoothstep(.55,1.,uGrow);
  if(uMode>2.5) open=1.;
  float loose=uMode<.5?clamp(uShed*1.7-seed*.7,0.,1.):0.;
  if(loose>0.){ at.y=mix(at.y,.05+.1*seed,loose*loose); at.x+=sin(loose*7.+seed*30.)*.9*loose; at.z+=cos(loose*6.+seed*50.)*.9*loose; open*=1.-smoothstep(.8,1.,loose); }
  float flutter=uMode<.5?sin(uTime*(2.+seed*2.)+seed*50.+at.x)*.16*uWind:0.;
  float turn=flutter+loose*9.+(uMode>1.5&&uMode<2.5?uTime*(1.2+seed):0.);
  vec3 side=normalize(cross(up,face)); face=cross(side,up);
  vec3 s2=side*cos(turn)+face*sin(turn), f2=face*cos(turn)-side*sin(turn);
  vec3 p=at+(s2*aPoint.x+up*aPoint.y+f2*aPoint.z)*size*open;
  if(uMode>2.5) p.xz+=vec2(.05,.03)*aPoint.y*aPoint.y*sin(uTime*1.6+at.x*1.3+at.z+seed)*uWind;
  vWorld=p; vLeaf=aPoint.xy; vTint=aTint.rgb*aTint.rgb; vState=state; vSeed=seed;
  vNormal=normalize(f2+up*aPoint.z*.6+s2*aPoint.x*.45);
  gl_Position=(uDepthOnly>.5?uSunView:uCamera)*vec4(p,1.);
}
`;
export const LEAF_FRAGMENT = `${AIR}
in vec3 vWorld; in vec3 vNormal; in vec2 vLeaf; in vec3 vTint; in float vState; in float vSeed; out vec4 color;
void main(){
  if(uDepthOnly>.5){ color=vec4(1.); return; }
  vec3 view=normalize(uEye-vWorld); vec3 n=normalize(vNormal); if(dot(n,view)<0.) n=-n;
  vec3 c=vTint*(.86+.28*vSeed);
  if(uMode>2.5){ // grass takes the ground's light, so it belongs to it
    vec3 g=c*(sunlight()*max(uSun.y,0.)*lit(vWorld)*(.45+.65*vLeaf.y)+skylight(vec3(0.,1.,0.))*(.35+.6*vLeaf.y));
    color=vec4(finish(haze(g,vWorld,.020)),1.); return;
  }
  // veins fan out from the stem, and the rim is paler
  vec2 q=vLeaf-vec2(0.,.42); float angle=atan(q.x,q.y), reach=length(q);
  float vein=.5+.5*sin(angle*58.); float near=1.-smoothstep(9.,26.,length(uEye-vWorld)/1.6);
  c*=1.-.16*vein*near; c=mix(c,c*vec3(1.18,1.12,.9),smoothstep(.45,.75,reach));
  if(reach<.02||q.y<0.) c=mix(vec3(.22,.17,.05),c,.35);
  float facing=dot(n,uSun);
  float shade=lit(vWorld);
  float front=max(facing,0.)*.75+.12, through=max(-facing,0.)*.62+pow(max(dot(-view,uSun),0.),3.)*.55;
  vec3 warm=mix(vec3(1.25,1.02,.45),vec3(1.),uNight);
  float inside=mix(.30,1.06,smoothstep(.15,1.05,length((vWorld-uCenter)/uRadius)));
  if(uMode>.5&&uMode<1.5) inside=.62;
  vec3 result=c*(sunlight()*(front+through*warm)*mix(.13,1.,shade)+skylight(n)*inside*1.05);
  float dim=step(.5,vState)*step(vState,1.5)*uFocus, glow=step(1.5,vState)*uFocus;
  float grey=dot(result,vec3(.3,.5,.2));
  result=mix(result,mix(vec3(grey),air(vec3(0.,.3,1.))*.35,.35)*.62,dim*.86);
  result+=glow*vTint*mix(.55,.95,uNight);
  color=vec4(finish(haze(result,vWorld,.0125)),1.);
}
`;
