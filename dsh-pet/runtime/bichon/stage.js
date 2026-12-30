'use strict';
// The same camera, material response and GLB are used for the window and exports.
async function createStage(canvas, url, span=1.04, center=.444) {
  const T=Pet3D;
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
  renderer.setClearColor(0,0);
  const scene=new T.Scene();
  const camera=new T.OrthographicCamera(-span/2,span/2,center+span/2,center-span/2,.01,10);
  camera.position.set(0,0,3);
  const sky=new T.HemisphereLight(0xfff8f6,0xe6d9ec,1.83);
  scene.add(sky);
  function lamp(color,power,x,y,z){
    const light=new T.DirectionalLight(color,power);
    light.position.set(x,y,z);scene.add(light);
  }
  lamp(0xfff3e3,1.72,-3,5,4);
  lamp(0xdeeaff,.78,4,2,3);
  lamp(0xffe1ce,2.25,1,3,-4);
  const loader=new T.GLTFLoader();
  const gltf=typeof url==='string' ? await loader.loadAsync(url) : await loader.parseAsync(url,'');
  const model=gltf.scene;
  scene.add(model);
  const bones={},morphs={},meshes=[];
  model.traverse(obj=>{
    if(obj.isBone)bones[obj.name]=obj;
    if(obj.isMesh){
      meshes.push(obj);obj.frustumCulled=false;
      for(const [key,i] of Object.entries(obj.morphTargetDictionary||{})){
        (morphs[key]??=[]).push([obj.morphTargetInfluences,i]);
      }
      if(obj.material.transparent)obj.material.depthWrite=false;
    }
  });
  const mixer=new T.AnimationMixer(model);
  const clips=Object.fromEntries(gltf.animations.map(c=>[c.name,c]));
  function setShape(name,value){for(const [list,i] of morphs[name]||[])list[i]=value;}
  function shape(name){const [list,i]=morphs[name][0];return list[i];}
  function draw(yaw=0){model.rotation.y=yaw;renderer.render(scene,camera);}
  function point(name){
    const v=bones[name].getWorldPosition(new T.Vector3()).project(camera);
    return [(1+v.x)/2,(1-v.y)/2];
  }
  return {renderer,scene,camera,model,mixer,clips,bones,meshes,morphs,setShape,shape,draw,point};
}
