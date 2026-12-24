import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from clay import *
import time,os
# wheel.py OUT WIDTH SAMPLES f f f ... | a-b:step
out,W,S=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
fr=[]
for q in sys.argv[4:]:
    if '-' in q:
        r,_,st=q.partition(':'); a,b=map(int,r.split('-')); fr+=range(a,b+1,int(st or 1))
    else: fr.append(int(q))
FPS=30; N=300
s=reset(W,W*9//16,S); world((.10,.16,.30),.12)
clay,t,b=nt('clay')
v=tex(t,'Noise',5,Detail=8); 
t.links.new(mix(t,ramp(t,v.outputs[0],[(.35,(0,0,0)),(.65,(1,1,1))]),(.20,.125,.085),(.29,.185,.125)),b.inputs['Base Color'])
rg=ramp(t,v.outputs[0],[(.3,(.22,)*3),(.7,(.42,)*3)]); t.links.new(rg,b.inputs['Roughness']); b.inputs['Coat Weight'].default_value=.45; b.inputs['Coat Roughness'].default_value=.12
w=tex(t,'Wave',7,Distortion=1.2); w.bands_direction='Z'; bump(t,b,w.outputs[1],.17,.02)
n=tex(t,'Noise',16,Detail=6); bump(t,b,n.outputs[0],.16,.012)
met,t,b=nt('met'); b.inputs['Metallic'].default_value=1; b.inputs['Base Color'].default_value=(.42,.44,.48,1); b.inputs['Roughness'].default_value=.33
r=tex(t,'Wave',14,Distortion=.3); r.wave_type='RINGS'; r.rings_direction='Z'; bump(t,b,r.outputs[1],.06,.01)
head=lathe('head',[(.0005,-.16),(1.45,-.16),(1.5,-.13),(1.5,-.03),(1.47,0),(.0005,0)],met,160)
slip=lathe('slip',[(.0005,.0),(.80,.004),(.84,.018),(.78,.034),(.6,.03),(.0005,.03)],clay,160,.10,3)
dark=plain('dark',(.035,.05,.085),.8,.1,3)
box('basin',(30,30,.1),(0,0,-.75),dark,0); box('wall',(40,.2,20),(0,7,5),dark,0)
# shelves of finished pots, far out of focus
wood=plain('wood',(.16,.10,.06),.6)
box('sh',(9,.7,.08),(2.4,5.4,1.35),wood,.01); box('sh2',(9,.7,.08),(2.4,5.4,2.95),wood,.01)
P=[(VASE,(.8,.75,.66)),(BOWL,(.36,.43,.33)),(JUG,(.1,.2,.36)),(BOTTLE,(.6,.55,.46)),(MUG,(.5,.2,.09)),(BOWL,(.7,.65,.58)),(VASE,(.16,.25,.36)),(JUG,(.5,.42,.32))]
for i,(p,c) in enumerate(P*2):
    row=i//8; lathe('p',shell(p,.03,6),glaze(f'p{i}',c,line=.2),48,.03,i,(-1.6+(i%8)*1.12+(.3 if row else 0),5.3,1.39 if not row else 2.99)).scale=(.72,)*3
area((-4.2,1.6,4.2),(0,0,.6),1.8,900,(1,.80,.58)); area((3.6,2.8,2.6),(0,0,.8),1.4,240,(.35,.62,1)); area((1.5,-6,4),(0,0,.5),4,85,(.7,.82,1)); area((2.4,3,5),(2.4,5.4,2),2.5,130,(1,.8,.6))
# keyframes: time, outside profile, wall thickness, floor height of the inside
def pr(*a): return list(zip(a[0::2],a[1::2]))
K=[(0.0,pr(.62,.02,.70,.12,.71,.26,.66,.40,.55,.50,.40,.565,.25,.59,.12,.60),.9,.58),
   (1.0,pr(.60,.02,.66,.12,.66,.28,.62,.44,.54,.55,.42,.61,.30,.63,.22,.625),.24,.50),
   (2.4,pr(.56,.02,.59,.12,.58,.28,.55,.46,.51,.62,.47,.74,.43,.82,.40,.85),.15,.10),
   (4.2,pr(.44,.02,.46,.16,.45,.42,.43,.72,.41,1.00,.39,1.24,.375,1.40,.37,1.48),.075,.06),
   (6.2,pr(.38,.02,.47,.13,.585,.44,.56,.82,.40,1.14,.27,1.33,.25,1.47,.29,1.58),.05,.05),
   (8.0,pr(.33,.02,.44,.13,.60,.45,.575,.84,.35,1.18,.195,1.37,.19,1.52,.29,1.68),.04,.05),
   (10.0,pr(.33,.02,.44,.13,.60,.45,.575,.84,.35,1.18,.195,1.37,.19,1.52,.29,1.68),.04,.05)]
def state(x):
    for a,b_ in zip(K,K[1:]):
        if x<=b_[0]:
            k=(x-a[0])/(b_[0]-a[0]); k=k*k*(3-2*k); L=lambda p,q:p+(q-p)*k
            return [(L(p[0],q[0]),L(p[1],q[1])) for p,q in zip(a[1],b_[1])],L(a[2],b_[2]),L(a[3],b_[3])
    return K[-1][1:]
def prof(x):
    p,th,fl=state(x); o=catmull(p,12); top=o[-1]; h=min(th,top[0]*1.6)
    lip=[(top[0]-h/2+h/2*math.cos(a),top[1]+min(h,.06)/2*math.sin(a)) for a in [math.pi*k/8 for k in range(1,8)]]
    ins=[(max(r-th,.001),max(z,fl)) for r,z in reversed(o)]
    return [(.0005,.02)]+o+lip+ins+[(.0005,fl)]
pot=lathe('pot',prof(0),glaze('fin',(.84,.80,.72),line=.42,rough=.2),200); slip.hide_render=True; bpy.data.worlds['w'].node_tree.nodes['Background'].inputs[0].default_value=(.95,.80,.62,1); bpy.data.worlds['w'].node_tree.nodes['Background'].inputs[1].default_value=.45; area((-6,0,5),(2,5,1.5),3,900,(1,.78,.52))
cam=camera((0,-6,2),(0,0,.8),58,1.6,(0,-.5,.8))
s.render.image_settings.file_format='JPEG'; s.render.image_settings.quality=96
os.makedirs(out,exist_ok=True)
for f in fr:
    fn=f'{out}/{f:04d}.jpg'
    if os.path.exists(fn): continue
    x=f/FPS; pf=prof(x); n=len(pf); co=[]
    sway=.035*max(0,1-x/2.2)+.006
    for i in range(200):
        a=2*math.pi*i/200; ca,sa=math.cos(a),math.sin(a)
        for r,z in pf:
            k=1+.035*noise.noise(Vector((ca*.9,sa*.9,z*1.3+x*.25)))*(1.2-min(x/8,1)*.7)
            co+= [r*k*ca+sway*z,r*k*sa,z]
    pot.data.vertices.foreach_set('co',co); pot.data.update()
    spin=x*2*math.pi*.62
    pot.rotation_euler[2]=head.rotation_euler[2]=slip.rotation_euler[2]=spin
    k=min(x/9,1); k=k*k*(3-2*k)
    ang=-.32+.42*k; d=5.3+1.2*k; h=1.15+.75*k; aim=Vector((-.62-.42*k,0,.46+.40*k))
    cam.location=(math.sin(ang)*d,-math.cos(ang)*d,h); cam.rotation_euler=(aim-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.dof.focus_distance=(Vector((0,-.45,.6))-cam.location).length
    s.render.filepath=fn; q=time.time(); bpy.ops.render.render(write_still=True); print('F',f,round(time.time()-q,1),flush=True)
