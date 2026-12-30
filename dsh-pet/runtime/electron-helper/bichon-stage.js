"use strict";

/* Built-in Bichon WebGL scene. It keeps the existing window bounds and input
 * hit testing while replacing the legacy video renderer with the GLB model. */
async function createBichonStage(canvas, width, height) {
  const T = Pet3D;
  const aspect = Math.max(width / Math.max(height, 1), 1);
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  // 透明窗口在 Windows 上经 WARP 软件合成；限制离屏像素，给拖动时的窗口合成留出时间。
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, 768 / width));
  renderer.setClearColor(0, 0);
  renderer.setSize(width, height, false);

  const scene = new T.Scene();
  // 取景对齐设计预览（design/bichon/live/gifs）：Blender 正交相机 ortho_scale=1.025、中心 y=0.43。
  // 模型实测（glTF 单位）：静止高 0.76，站立/跳跃类动画最高 0.909（success）、最低 -0.054（dizzy/drag/drop），
  // 宽度 ±0.40。旧的 0.86 取景框只覆盖 y∈[-0.378, 0.482]，把帽子/头顶裁在 canvas 上沿、脚掌裁在下沿。
  const verticalSpan = 1.025;
  const centerY = 0.43;
  const halfWidth = (verticalSpan * aspect) / 2;
  const halfHeight = verticalSpan / 2;
  const camera = new T.OrthographicCamera(
    -halfWidth,
    halfWidth,
    centerY + halfHeight,
    centerY - halfHeight,
    0.01,
    10,
  );
  // 轻微俯视，远侧的脚掌落在稍高的地面线上，四足交错时仍能分辨。
  camera.position.set(0, 0.3, 3);
  camera.lookAt(0, 0, 0);
  scene.add(new T.HemisphereLight(0xfff8f6, 0xe6d9ec, 1.83));

  const lamp = (color, power, x, y, z) => {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  };
  lamp(0xfff3e3, 1.72, -3, 5, 4);
  lamp(0xdeeaff, 0.78, 4, 2, 3);
  lamp(0xffe1ce, 2.25, 1, 3, -4);

  const gltfUrl = typeof BRIDGE !== 'undefined' && BRIDGE ? BASE + '/bichon.glb' : './bichon.glb';
  const gltf = await new T.GLTFLoader().loadAsync(gltfUrl);
  const model = gltf.scene;
  scene.add(model);
  const bones = {};
  model.traverse((object) => {
    if (object.isBone) bones[object.name] = object;
    if (object.isMesh) object.frustumCulled = false;
  });

  const mixer = new T.AnimationMixer(model);
  const clips = Object.fromEntries(gltf.animations.map((clip) => [clip.name, clip]));
  // 中文配置动画名（assets/config.jsonc：107 个配置动画 + 3 段睡觉 + 5 个开饭玩法）→ GLB 片段名。
  // 之前只做英文子串匹配，中文名全部落空 → 永远退回 idle_breathe，桌面上看起来就是「一动不动」。
  const CLIP_ALIASES = {
    '待机呼吸休闲': 'idle_breathe',
    '东张西望': 'look_around',
    '被鼠标拖拽悬空反馈': 'drag',
    '点击回应-开心跃动': 'happy',
    '点击回应-害羞惊讶': 'shy',
    '点击回应-傲娇生气': 'pout',
    '点击回应-挠痒咯咯笑': 'scratch_ear',
    '点击回应-元气挥手': 'paw_wave',
    '碰撞回应-眩晕扶额': 'dizzy',
    '螃蟹走路': 'walk',
    '原地漂浮踏步': 'hover',
    '原地左转奔跑': 'return_home',
    // 小动作
    '悠闲哼歌': 'happy',
    '超大伸懒腰': 'stretch',
    '原地敲击桌面互动': 'tap_body',
    '原地重力下蹲压缩': 'land',
    '哈欠连天': 'sleepy',
    '原地小憩沉眠': 'sleep',
    '女仆屈膝礼仪': 'sit_pretty',
    '被吓一跳': 'sneeze',
    '小幅度原地360度旋转展示': 'chase_tail',
    '偷吃零食被抓住': 'sniff',
    '用鲸鱼尾巴拍打地面': 'tap_body',
    '打瞌睡被惊醒': 'wake',
    '照镜子': 'gaze_wander',
    '整体换装试色': 'shake_body',
    '轻快记录': 'tap_body',
    '写代码': 'working',
    '摇扇纳凉': 'paw_wave',
    '晨间刷牙': 'shake_body',
    // 玩耍
    '原地专心玩魔方': 'thinking',
    '原地蹲下玩玩具汽车': 'sniff',
    '鲸鱼吐泡泡特效': 'whale_badge',
    '原地跳跃抓碎头顶物品': 'double_jump',
    '玩游戏气急败坏': 'pout',
    '玩水枪': 'shake_body',
    '小提琴演奏': 'sit_pretty',
    '蓝鲸现世': 'whale_badge',
    '优雅女仆舞': 'weight_shift',
    '轻快摇摆舞': 'weight_shift',
    '可爱宅舞': 'happy',
    '吹气球': 'sneeze',
    '动物环绕': 'look_around',
    '放风筝': 'gaze_wander',
    '拆礼物': 'tap_body',
    '变鸽子': 'whale_badge',
    '扑克魔术': 'high_five',
    '抽陀螺': 'chase_tail',
    '吹笛子': 'speaking',
    '蝴蝶蜜蜂环绕头顶开花': 'look_around',
    '撸猫': 'pet_head',
    '凭空生花': 'high_five',
    '骑木马': 'hop',
    '三球抛接': 'double_jump',
    '踢毽子': 'hop',
    '下五子棋': 'thinking',
    '荡秋千': 'weight_shift',
    // 吃什么
    '吃白饭': 'sniff',
    '大口吃零食': 'sniff',
    '吃Token': 'lick_nose',
    '吃早餐': 'sniff',
    '吃午餐': 'sniff',
    '吃晚餐': 'sniff',
    '吃冰淇淋融化': 'lick_nose',
    '吃大闸蟹': 'sniff',
    '吃糖葫芦': 'lick_nose',
    '吃长寿面': 'sniff',
    '吃西瓜': 'sniff',
    '涮火锅': 'sniff',
    // 时节
    '被落叶淹没': 'shake_body',
    '中秋赏月吃月饼': 'sniff',
    '堆雪人': 'hop',
    '放烟花': 'look_around',
    '吃粽子': 'sniff',
    '吃年糕': 'sniff',
    '吃青团': 'sniff',
    '吃腊八粥': 'sniff',
    '吃重阳糕': 'sniff',
    '收红包': 'happy',
    '写福字': 'tap_body',
    '穿针乞巧': 'tap_body',
    '舞狮头': 'double_jump',
    '讨糖南瓜灯': 'happy',
    '插茱萸赏菊': 'sniff',
    '放河灯': 'paw_wave',
    '萌化小幽灵': 'shy',
    '装点圣诞树': 'tap_body',
    '放孔明灯': 'gaze_wander',
    '吃汤圆': 'sniff',
    '吃饺子': 'sniff',
    // 文字
    '是啊，吃什么': 'thinking',
    '深度思考碎碎念': 'thinking',
    // 事件：余额 / 碎碎念 / 工作状态
    '余额-钱袋满溢': 'success',
    '余额-金袋叮当': 'happy',
    '余额-钱袋如常': 'idle_breathe',
    '余额-数金皱眉': 'thinking',
    '余额-袋空如洗': 'sad',
    '余额-分文不剩': 'sad',
    '碎碎念-擦桌碎碎念': 'working',
    '碎碎念-发呆碎碎念': 'thinking',
    '碎碎念-对屏碎碎念': 'speaking',
    '工作状态-思考冒泡': 'thinking',
    '工作状态-忙碌点按': 'working',
    '工作状态-清点归档': 'tap_body',
    '工作状态-原地踱步张望': 'look_around',
    '工作状态-雀跃庆祝': 'success',
    '工作状态-垂头叹气冒汗': 'error',
    // 睡觉三段
    '睡觉-开始': 'curl_up',
    '睡觉-循环': 'sleep',
    '睡觉-起来': 'wake',
    // 开饭玩法
    '开心小跑': 'walk',
    '侧身急躁跑': 'hop',
    '期待开饭': 'sniff',
    '吃饭·碗饭': 'sniff',
    '吃饭团': 'lick_nose',
  };
  // 中文关键词兜底：配置里出现未收录的新动画名时按语义就近选片段，不再一律退回发呆。
  const KEYWORD_RULES = [
    ['哈欠', 'sleepy'], ['懒腰', 'stretch'], ['惊醒', 'wake'], ['醒', 'wake'], ['睡', 'sleep'],
    ['舔', 'lick_nose'], ['吃', 'sniff'], ['闻', 'sniff'], ['嗅', 'sniff'],
    ['写', 'working'], ['敲', 'tap_body'], ['拍', 'tap_body'], ['画', 'tap_body'], ['记', 'tap_body'],
    ['思考', 'thinking'], ['魔方', 'thinking'], ['棋', 'thinking'], ['念', 'speaking'], ['说', 'speaking'], ['唱', 'speaking'], ['歌', 'speaking'], ['笛', 'speaking'],
    ['挥手', 'paw_wave'], ['挥', 'paw_wave'], ['扇', 'paw_wave'], ['舞', 'weight_shift'], ['摇', 'weight_shift'], ['荡', 'weight_shift'],
    ['跳', 'double_jump'], ['跃', 'double_jump'], ['踢', 'hop'], ['跑', 'return_home'], ['踱', 'walk'], ['走', 'walk'],
    ['转', 'chase_tail'], ['旋', 'chase_tail'], ['陀螺', 'chase_tail'],
    ['晕', 'dizzy'], ['拖', 'drag'], ['吓', 'sneeze'], ['吹', 'sneeze'],
    ['害羞', 'shy'], ['气急', 'pout'], ['傲娇', 'pout'], ['生气', 'pout'], ['皱眉', 'pout'],
    ['庆祝', 'success'], ['雀跃', 'success'], ['红包', 'happy'], ['开心', 'happy'], ['笑', 'happy'],
    ['叹', 'sad'], ['难过', 'sad'], ['哭', 'sad'], ['空', 'sad'],
    ['张望', 'look_around'], ['看', 'look_around'], ['赏', 'look_around'], ['镜', 'gaze_wander'],
    ['摸', 'pet_head'], ['撸', 'pet_head'], ['亲', 'pet_head'], ['头', 'head_tilt'],
    ['抖', 'shake_body'], ['甩', 'shake_body'], ['换装', 'shake_body'],
    ['击掌', 'high_five'], ['鲸', 'whale_badge'], ['币', 'whale_badge'], ['魔法', 'whale_badge'],
    ['漂浮', 'hover'], ['飞', 'hover'], ['回家', 'return_home'], ['提醒', 'reminder'], ['忙', 'working'],
    ['坐', 'sit_pretty'], ['礼仪', 'sit_pretty'], ['乖', 'sit_pretty'], ['眨', 'blink'], ['耳', 'scratch_ear'], ['挠', 'scratch_ear'], ['尾', 'tail_idle'],
  ];
  const actionFor = (name) => {
    const raw = String(name == null ? '' : name).trim();
    if (!raw) return 'idle_breathe';
    if (clips[raw]) return raw;
    const alias = CLIP_ALIASES[raw];
    if (alias && clips[alias]) return alias;
    const value = raw.toLowerCase();
    const rules = [
      ['sleep', 'sleep'], ['curl', 'curl_up'], ['drag', 'drag'], ['drop', 'drop'], ['land', 'land'],
      ['wake', 'wake'], ['blink', 'blink'], ['gaze', 'gaze_wander'], ['ear', 'ear_twitch'],
      ['tail', 'tail_idle'], ['head', 'head_tilt'], ['wave', 'paw_wave'], ['scratch', 'scratch_ear'],
      ['shake', 'shake_body'], ['sneeze', 'sneeze'], ['stretch', 'stretch'], ['chase', 'chase_tail'],
      ['pretty', 'sit_pretty'], ['happy', 'happy'], ['success', 'success'], ['error', 'error'],
      ['sad', 'sad'], ['sleepy', 'sleepy'], ['think', 'thinking'], ['listen', 'listening'],
      ['work', 'working'], ['speak', 'speaking'], ['remind', 'reminder'], ['hover', 'hover'],
      ['whale', 'whale_badge'], ['badge', 'whale_badge'], ['tap', 'tap_body'], ['pet', 'pet_head'],
      ['lick', 'lick_nose'], ['dizzy', 'dizzy'], ['double', 'double_jump'], ['hop', 'hop'],
      ['walk', 'walk'], ['return', 'return_home'], ['idle', 'idle_breathe'],
    ];
    const hit = rules.find(([needle]) => value.includes(needle));
    if (hit && clips[hit[1]]) return hit[1];
    const zh = KEYWORD_RULES.find(([needle]) => raw.includes(needle));
    if (zh && clips[zh[1]]) return zh[1];
    return 'idle_breathe';
  };
  // 肩、肘、膝与足底接触点已在 GLB 里联合解算。入场与退场由 mixer 一起混合骨架和站姿体型。
  const quickReactions = new Set(['pet_head', 'tap_body', 'high_five', 'shy', 'pout', 'happy', 'double_jump', 'paw_wave']);
  const walkClips = new Set(['walk', 'return_home']);
  const sleepClips = new Set(['sleep', 'curl_up', 'wake']);

  let activeAction = null;
  // 快速抓起、抛下、落地可能在一次淡入内连续发生。保留所有仍可见的动作及切换瞬间的权重。
  const fading = new Map();
  let fadeStart = 0;
  let fadeDuration = 0;
  let activeEnded = null;
  let stride = null;
  let playGen = 0;
  let paused = false;
  let disposed = false;
  let gazeX = 0;
  let gazeY = 0;
  let lookX = 0;
  let lookY = 0;
  let facing = 'left';
  let tiltDeg = 0;
  let lean = 0;
  let idleYaw = 0;
  let walkYaw = 0;
  let nextBlink = 1.5;
  const eyelids = [];
  model.traverse((mesh) => {
    const dict = mesh.morphTargetDictionary;
    if (!dict) return;
    for (const key of ['blink_L', 'blink_R']) {
      if (key in dict) eyelids.push({ weights: mesh.morphTargetInfluences, index: dict[key], happy: dict.happy_eyes });
    }
  });
  // 二次动作只在绘制期间叠加，再还原骨骼。不能把上一帧的偏转写回混合器。
  const accents = ['head', 'chest', 'ear_L_01', 'ear_R_01', 'tail_01', 'tail_02', 'hat_pompom']
    .map((key) => bones[key]);
  const rest = accents.map(() => new T.Quaternion());
  const draw = (dt) => {
    const t = mixer.time;
    const name = activeAction?.getClip().name;
    const walking = walkClips.has(name);
    const side = facing === 'right' ? -1 : 1;
    const ease = 1 - Math.exp(-dt * 9);
    lookX += (gazeX - lookX) * ease;
    lookY += (gazeY - lookY) * ease;
    lean += (Math.max(-12, Math.min(12, -tiltDeg)) * Math.PI / 180 - lean) * ease;
    idleYaw += ((walking ? 0 : -0.055 * side) - idleYaw) * ease;
    walkYaw += ((walking ? -0.98 * side : 0) - walkYaw) * ease;
    // 绕身体中心倾斜，避免绕脚尖旋转时横飞出画布。左右转向不翻到背面。
    model.rotation.set(0, idleYaw + walkYaw, lean, 'ZXY');
    model.position.set(0.35 * Math.sin(lean), 0.35 * (1 - Math.cos(lean)), 0);
    // 呼吸和清醒时的小动作也随可见的动画权重淡入淡出。
    const activeWeight = activeAction?.getEffectiveWeight() ?? 0;
    let sleepWeight = sleepClips.has(name) ? activeWeight : 0;
    let walkWeight = walking ? activeWeight : 0;
    for (const action of fading.keys()) {
      const fadingName = action.getClip().name;
      if (sleepClips.has(fadingName)) sleepWeight += action.getEffectiveWeight();
      else if (walkClips.has(fadingName)) walkWeight += action.getEffectiveWeight();
    }
    const awakeWeight = Math.max(0, 1 - sleepWeight);
    if (awakeWeight === 0) {
      renderer.render(scene, camera);
      return;
    }
    const [head, chest, left, right, tail, tip, pom] = accents;
    for (let i = 0; i < accents.length; i++) rest[i].copy(accents[i].quaternion);
    const chestY = chest.position.y;
    const breath = Math.sin(t * 2.6);
    const wag = Math.sin(t * 6.3 + 0.6 * Math.sin(2 * t));
    const breathWeight = Math.max(0, awakeWeight - walkWeight);
    chest.position.y += 0.004 * breath * breathWeight;
    chest.rotation.z += 0.018 * Math.sin(2 * t) * breathWeight;
    // 回望角随身体的走路偏航一起缓动，停步时不瞬间收头。
    head.rotation.y += (0.11 * lookX + 0.095 * Math.sin(t * 1.7) - 0.29 * walkYaw) * awakeWeight;
    head.rotation.x += (0.06 * lookY + 0.037 * Math.sin(t * 2.6 - 0.7)) * awakeWeight;
    head.rotation.z += 0.036 * Math.sin(t * 1.9) * awakeWeight;
    left.rotation.z += 0.05 * Math.sin(3.2 * t) * awakeWeight;
    right.rotation.z -= 0.05 * Math.sin(3.2 * t - 0.7) * awakeWeight;
    tail.rotation.x += 0.19 * wag * awakeWeight;
    tail.rotation.y += 0.22 * wag * awakeWeight;
    tip.rotation.z += 0.17 * Math.sin(t * 6.3 - 0.7) * awakeWeight;
    pom.rotation.z += 0.08 * Math.sin(t * 2.6 - 1) * awakeWeight;
    const blinking = t - nextBlink;
    if (blinking > 0.24) nextBlink = t + 2.2 + Math.random() * 3;
    const blink = blinking >= 0 && blinking < 0.24 ? Math.sin(Math.PI * blinking / 0.24) ** 2 : 0;
    for (const lid of eyelids) {
      lid.original = lid.weights[lid.index];
      // 避免闭眼和笑眼两种变形相加把眼睛压穿脸。
      lid.weights[lid.index] = Math.max(lid.original, blink * awakeWeight * (1 - (lid.weights[lid.happy] || 0)));
    }
    renderer.render(scene, camera);
    for (const lid of eyelids) lid.weights[lid.index] = lid.original;
    for (let i = 0; i < accents.length; i++) accents[i].quaternion.copy(rest[i]);
    chest.position.y = chestY;
  };

  mixer.addEventListener('finished', (event) => {
    if (event.action !== activeAction || !activeEnded) return;
    const cb = activeEnded;
    const gen = playGen;
    activeEnded = null;
    queueMicrotask(() => {
      if (!disposed && gen === playGen) cb();
    });
  });

  let last;
  const tick = (time) => {
    if (disposed) return;
    const dt = last === undefined ? 0 : Math.min(0.1, (time - last) / 1000);
    last = time;
    if (!paused) {
      if (fading.size) {
        const remaining = Math.max(0, 1 - (mixer.time + dt - fadeStart) / fadeDuration);
        let total = 0;
        for (const [action, weight] of fading) {
          action.setEffectiveWeight(weight * remaining);
          if (remaining === 0) action.stop();
          total += weight * remaining;
        }
        activeAction.setEffectiveWeight(Math.max(0, 1 - total));
        if (remaining === 0) fading.clear();
      }
      mixer.update(dt);
      if (stride) {
        const progress = Math.min(1, (mixer.time - stride.start) / stride.duration);
        stride.advance(progress);
        if (progress === 1) stride = null;
      }
      draw(dt);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return {
    renderer,
    mixer,
    clips,
    get currentClip() {
      return activeAction?.getClip().name;
    },
    setGaze(x, y) {
      gazeX = Math.max(-1, Math.min(1, Number(x) || 0));
      gazeY = Math.max(-1, Math.min(1, Number(y) || 0));
    },
    setPose(nextFacing, nextTiltDeg) {
      facing = nextFacing === 'right' ? 'right' : 'left';
      tiltDeg = Number(nextTiltDeg) || 0;
    },
    play(name, once, onEnded, walk) {
      const clip = walk ? clips.walk : clips[actionFor(name)] || clips.idle_breathe;
      if (!clip) return false;
      playGen++;
      const previous = activeAction;
      const from = previous?.getClip();
      const reverse = (from === clips.curl_up && clip === clips.wake) || (from === clips.wake && clip === clips.curl_up);
      activeAction = mixer.clipAction(clip);
      const returning = fading.delete(activeAction);
      const resumeTime = returning && (!once || reverse) ? activeAction.time : 0;
      activeAction.reset();
      // 若目标本身还在淡出，沿用它的时间和权重，按普通混合接回，否则同帧打断会丢失这部分权重。
      if (reverse && !returning) {
        // 趴下和起身是同一姿势曲线的两个方向，时长不同。按进度接续，不再叠加正在反向的旧动作。
        activeAction.time = (1 - previous.time / from.duration) * clip.duration;
        activeAction.setEffectiveWeight(previous.getEffectiveWeight());
        previous.setEffectiveWeight(0).stop();
      } else {
        activeAction.time = resumeTime;
        if (previous && previous !== activeAction) fading.set(previous, previous.getEffectiveWeight());
        let total = 0;
        for (const action of fading.keys()) {
          const weight = action.getEffectiveWeight();
          fading.set(action, weight);
          total += weight;
        }
        activeAction.setEffectiveWeight(Math.max(0, 1 - total));
        fadeStart = mixer.time;
        fadeDuration = Math.min(quickReactions.has(clip.name) ? 0.095 : 0.22, clip.duration / 3);
      }
      activeEnded = once ? onEnded : null;
      activeAction.clampWhenFinished = once;
      // 步幅与骨骼用同一个时钟。低帧率、暂停或动作被打断时，窗口不会脱离脚步继续滑动。
      const count = walk ? walk.cycles : 1;
      stride = walk ? { start: mixer.time, duration: count * clip.duration, advance: walk.advance } : null;
      activeAction.setLoop(once && count === 1 ? T.LoopOnce : T.LoopRepeat, once ? count : Infinity);
      activeAction.play();
      return true;
    },
    stopWalk() {
      stride = null;
    },
    setPaused(next) {
      paused = !!next;
    },
    dispose() {
      disposed = true;
      mixer.stopAllAction();
      renderer.dispose();
    },
  };
}
