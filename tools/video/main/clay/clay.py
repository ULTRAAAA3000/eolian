import bpy, math, random
from mathutils import Vector, noise
def reset(w,h,samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s=bpy.context.scene
    s.render.engine='CYCLES'; s.cycles.samples=samples; s.cycles.use_denoising=True
    s.cycles.use_adaptive_sampling=True; s.cycles.adaptive_threshold=.03
    s.cycles.max_bounces=5; s.cycles.diffuse_bounces=3; s.cycles.glossy_bounces=2; s.cycles.transmission_bounces=1
    s.cycles.caustics_reflective=False; s.cycles.caustics_refractive=False
    s.render.use_persistent_data=True
    s.render.resolution_x=w; s.render.resolution_y=h
    s.view_settings.view_transform='AgX'
    try: s.view_settings.look='AgX - Medium High Contrast'
    except Exception as e: print(e)
    return s
def nt(name):
    m=bpy.data.materials.new(name); m.use_nodes=True
    t=m.node_tree; return m,t,t.nodes['Principled BSDF']
def ramp(t,fac,stops):
    r=t.nodes.new('ShaderNodeValToRGB'); e=r.color_ramp.elements
    while len(e)<len(stops): e.new(.5)
    for q,(p,c) in zip(e,stops): q.position=p; q.color=(*c,1)
    t.links.new(fac,r.inputs[0]); return r.outputs[0]
def tex(t,kind,scale,**k):
    c=t.nodes.new('ShaderNodeTexCoord'); n=t.nodes.new('ShaderNodeTex'+kind)
    n.inputs['Scale'].default_value=scale
    for a,b in k.items(): n.inputs[a].default_value=b
    t.links.new(c.outputs['Object'],n.inputs['Vector']); return n
def mix(t,f,a,b):
    m=t.nodes.new('ShaderNodeMix'); m.data_type='RGBA'
    t.links.new(f,m.inputs[0]) if not isinstance(f,(int,float)) else setattr(m.inputs[0],'default_value',f)
    for s,v in((m.inputs[6],a),(m.inputs[7],b)):
        t.links.new(v,s) if hasattr(v,'node') else setattr(s,'default_value',(*v,1))
    return m.outputs[2]
def bump(t,b,h,strength,dist=.02):
    n=t.nodes.new('ShaderNodeBump'); n.inputs['Strength'].default_value=strength; n.inputs['Distance'].default_value=dist
    t.links.new(h,n.inputs['Height'])
    if b.inputs['Normal'].is_linked: t.links.new(b.inputs['Normal'].links[0].from_socket,n.inputs['Normal'])
    t.links.new(n.outputs[0],b.inputs['Normal'])
def glaze(name,top,body=(.42,.30,.21),line=.35,rough=.22,speck=(.09,.05,.03),drip=.05):
    """Raw speckled stoneware below, a dipped glaze above the line (object z)."""
    m,t,b=nt(name)
    sp=tex(t,'Voronoi',55); spf=ramp(t,sp.outputs['Distance'],[(.0,(1,1,1)),(.13,(1,1,1)),(.2,(0,0,0))])
    pick=tex(t,'Noise',14); pf=ramp(t,pick.outputs[0],[(.5,(0,0,0)),(.56,(1,1,1))])
    mm=t.nodes.new('ShaderNodeMath'); mm.operation='MULTIPLY'; t.links.new(spf,mm.inputs[0]); t.links.new(pf,mm.inputs[1])
    var=tex(t,'Noise',3.2,Detail=6)
    g=mix(t,ramp(t,var.outputs[0],[(.3,(0,0,0)),(.7,(1,1,1))]),tuple(c*.82 for c in top),top)
    g=mix(t,mm.outputs[0],g,speck); r=mix(t,mm.outputs[0],body,tuple(c*.35 for c in body))
    c=t.nodes.new('ShaderNodeTexCoord'); x=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(c.outputs['Object'],x.inputs[0])
    wob=tex(t,'Noise',2.4); a=t.nodes.new('ShaderNodeMath'); a.operation='MULTIPLY_ADD'
    t.links.new(wob.outputs[0],a.inputs[0]); a.inputs[1].default_value=drip*2; t.links.new(x.outputs[2],a.inputs[2])
    f=t.nodes.new('ShaderNodeMapRange'); f.inputs[1].default_value=line+drip-.006; f.inputs[2].default_value=line+drip+.006
    t.links.new(a.outputs[0],f.inputs[0]); f=f.outputs[0]
    t.links.new(mix(t,f,r,g),b.inputs['Base Color'])
    ro=t.nodes.new('ShaderNodeMapRange'); ro.inputs[3].default_value=.85; ro.inputs[4].default_value=rough
    t.links.new(f,ro.inputs[0]); t.links.new(ro.outputs[0],b.inputs['Roughness'])
    bump(t,b,f,.5,.012)
    w=tex(t,'Wave',9,Distortion=.6); w.bands_direction='Z'; bump(t,b,w.outputs[1],.12,.02)
    n=tex(t,'Noise',22,Detail=5); bump(t,b,n.outputs[0],.12,.01)
    return m
def catmull(p,n):
    o=[]
    for i in range(len(p)-1):
        a=p[max(i-1,0)];b=p[i];c=p[i+1];d=p[min(i+2,len(p)-1)]
        for k in range(n):
            t=k/n
            o.append(tuple(.5*(2*b[j]+(c[j]-a[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t*t+(3*b[j]-a[j]-3*c[j]+d[j])*t**3) for j in(0,1)))
    return o+[p[-1]]
def shell(prof,thick=.035,n=14):
    """closed profile: outside going up, rounded lip, inside going down"""
    o=catmull(prof,n); top=o[-1]
    lip=[(top[0]-thick/2+thick/2*math.cos(a),top[1]+thick/2*math.sin(a)) for a in [math.pi*k/6 for k in range(1,6)]]
    ins=[(max(r-thick,0.001),max(z,o[0][1]+thick*1.3)) for r,z in reversed(o)]
    return [(0.0005,o[0][1])]+o+lip+ins+[(0.0005,ins[-1][1])]
def lathe(name,prof,mat=None,seg=128,wob=0,seed=0,loc=(0,0,0)):
    v=[];f=[];n=len(prof)
    for i in range(seg):
        a=2*math.pi*i/seg
        for r,z in prof:
            k=1+wob*noise.noise(Vector((math.cos(a)*.8+seed,math.sin(a)*.8,z*1.5)))
            v.append((r*k*math.cos(a),r*k*math.sin(a),z))
    for i in range(seg):
        for j in range(n-1):
            f.append((i*n+j,((i+1)%seg)*n+j,((i+1)%seg)*n+j+1,i*n+j+1))
    me=bpy.data.meshes.new(name); me.from_pydata(v,[],f); me.polygons.foreach_set('use_smooth',[True]*len(f)); me.update()
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o); o.location=loc
    if mat: me.materials.append(mat)
    return o
def area(loc,target,size,power,col=(1,1,1),sy=None):
    l=bpy.data.lights.new('a','AREA'); l.energy=power; l.size=size; l.color=col
    if sy: l.shape='RECTANGLE'; l.size_y=sy
    o=bpy.data.objects.new('a',l); bpy.context.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
def camera(loc,target,lens=60,fstop=None,focus=None):
    c=bpy.data.cameras.new('c'); c.lens=lens; o=bpy.data.objects.new('c',c); bpy.context.collection.objects.link(o)
    o.location=loc; o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    if fstop: c.dof.use_dof=True; c.dof.aperture_fstop=fstop; c.dof.focus_distance=(Vector(focus or target)-Vector(loc)).length
    bpy.context.scene.camera=o; return o
def plain(name,col,rough=.7,b_=.15,scale=8):
    m,t,b=nt(name); v=tex(t,'Noise',scale,Detail=8)
    t.links.new(mix(t,v.outputs[0],tuple(c*.88 for c in col),col),b.inputs['Base Color']); b.inputs['Roughness'].default_value=rough
    if b_: bump(t,b,v.outputs[0],b_,.02)
    return m
def world(col,s):
    w=bpy.data.worlds.new('w'); bpy.context.scene.world=w; w.use_nodes=True
    b=w.node_tree.nodes['Background']; b.inputs[0].default_value=(*col,1); b.inputs[1].default_value=s
def box(name,size,loc,mat,bevel=.01,rot=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.scale=size; o.rotation_euler[2]=rot
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel: q=o.modifiers.new('b','BEVEL'); q.width=bevel; q.segments=3
    o.data.materials.append(mat); return o
def tube(pts,rad,mat,parent=None):
    c=bpy.data.curves.new('t','CURVE'); c.dimensions='3D'; c.bevel_depth=rad; c.bevel_resolution=6; c.use_fill_caps=True
    s=c.splines.new('BEZIER'); s.bezier_points.add(len(pts)-1)
    for q,p in zip(s.bezier_points,pts): q.co=p; q.handle_left_type=q.handle_right_type='AUTO'
    o=bpy.data.objects.new('t',c); bpy.context.collection.objects.link(o); c.materials.append(mat); o.parent=parent; return o
VASE=[(.30,0),(.40,.10),(.52,.42),(.50,.80),(.30,1.12),(.17,1.30),(.17,1.45),(.25,1.60)]
MUG=[(.30,0),(.36,.04),(.38,.3),(.375,.6),(.38,.80)]
BOWL=[(.24,0),(.26,.06),(.45,.16),(.66,.36),(.74,.56)]
JUG=[(.34,0),(.42,.08),(.50,.36),(.42,.74),(.27,.98),(.28,1.16)]
PLATE=[(.45,0),(.48,.03),(.78,.07),(.90,.15)]
BOTTLE=[(.26,0),(.34,.08),(.36,.5),(.30,.78),(.10,1.0),(.09,1.42),(.13,1.50)]
