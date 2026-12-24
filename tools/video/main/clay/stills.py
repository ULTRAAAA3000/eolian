import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from clay import *
which,scale,samples=sys.argv[-3],float(sys.argv[-2]),int(sys.argv[-1])
SAGE=(.36,.43,.33);CREAM=(.80,.74,.63);BLUE=(.09,.15,.22);RUST=(.38,.16,.08);WHITE=(.84,.81,.75)
def mug(x,y,m,rot,s=1):
    o=lathe('mug',shell(MUG,.03),m,loc=(x,y,0),wob=.02,seed=x*3); o.rotation_euler[2]=rot; o.scale=(s,)*3
    tube([(.36,0,.66),(.60,0,.62),(.64,0,.40),(.37,0,.18)],.042,m,o); return o
def stems(x,y,z,n,seed,mat,lm):
    random.seed(seed)
    for i in range(n):
        a=random.uniform(0,6.28);l=random.uniform(.8,1.35);sp=random.uniform(.12,.5)
        p=[(x,y,z-.5),(x+math.cos(a)*sp*.2,y+math.sin(a)*sp*.2,z+.1),(x+math.cos(a)*sp*.6,y+math.sin(a)*sp*.6,z+l*.6),(x+math.cos(a)*sp,y+math.sin(a)*sp,z+l)]
        tube(p,.007,mat)
        for k in range(16):
            t=.35+.65*k/15; q=[p[2][j]+(p[3][j]-p[2][j])*(t-.35)/.65 for j in range(3)]
            bpy.ops.mesh.primitive_uv_sphere_add(segments=10,ring_count=6,radius=1,location=[q[0]+random.uniform(-.045,.045),q[1]+random.uniform(-.045,.045),q[2]])
            o=bpy.context.object; o.scale=(.018,.018,.042); o.rotation_euler=(random.uniform(-.8,.8),random.uniform(-.8,.8),0); o.data.materials.append(lm); bpy.ops.object.shade_smooth()
def room(wall,table):
    box('table',(14,6,.2),(0,0,-.1),table,.03); box('wall',(20,.2,12),(0,2.6,3),wall,0)
dims={'hero':(1920,1080),'mug':(1000,1000),'bowl':(1000,1000),'vase':(1000,1000),'class':(1200,900)}[which]
s=reset(int(dims[0]*scale),int(dims[1]*scale),samples); world((.75,.82,1),.28)
wall=plain('wall',(.70,.62,.52),.95,.25,3); table=plain('table',(.62,.52,.41),.6,.1,5)
area((-5,-2.5,4.5),(0,0,.6),1.6,620,(1,.86,.70)); area((4,-4,3),(0,0,.5),4,60,(.8,.88,1))
if which=='hero':
    room(wall,table)
    lathe('v',shell(VASE),glaze('g1',WHITE,line=.42),loc=(1.15,.35,0),wob=.03)
    stems(1.15,.35,1.5,9,4,plain('st',(.30,.20,.10)),plain('lf',(.62,.42,.20),.8,0))
    lathe('j',shell(JUG),glaze('g2',BLUE,line=.3,rough=.16),loc=(2.25,.05,0),wob=.03,seed=2)
    b=lathe('b',shell(BOWL),glaze('g3',SAGE,line=.12),loc=(.15,-.45,0),wob=.02,seed=5); b.scale=(.85,)*3
    mug(3.15,-.45,glaze('g4',RUST,line=.25),-.5,.8)
    lathe('bt',shell(BOTTLE),glaze('g5',CREAM,line=.6),loc=(3.1,.75,0),wob=.02,seed=8)
    camera((.35,-8.6,1.8),(.35,0,1.12),58,2.0,(1.4,-.1,.6))
elif which=='mug':
    room(plain('w2',(.52,.55,.47),.95,.2,3),table); mug(0,0,glaze('g',RUST,line=.25),-.55,1.25); camera((0,-5.2,1.5),(0,0,.5),70,2.4,(0,-.4,.5))
elif which=='bowl':
    room(plain('w2',(.66,.52,.42),.95,.2,3),table)
    lathe('b2',shell(BOWL),glaze('g0',WHITE,line=.12),loc=(0,0,0),wob=.02,seed=2).scale=(1.15,)*3
    b=lathe('b',shell(BOWL),glaze('g',SAGE,line=.12),loc=(.02,0,.17),wob=.02,seed=5); b.scale=(1.05,)*3; camera((0,-5.4,2.6),(0,0,.42),68,2.4,(0,-.5,.5))
elif which=='vase':
    room(plain('w2',(.45,.50,.56),.95,.2,3),table); lathe('v',shell(VASE),glaze('g',CREAM,line=.42),wob=.03)
    stems(0,0,1.5,5,9,plain('st',(.30,.20,.10)),plain('lf',(.70,.50,.26),.8,0)); camera((0,-7,1.9),(0,0,1.15),62,2.4,(0,-.4,.9))
s.render.image_settings.file_format='PNG'; s.render.filepath=f'{which}.png'
import time;t=time.time();bpy.ops.render.render(write_still=True);print(which,'SEC',time.time()-t)
