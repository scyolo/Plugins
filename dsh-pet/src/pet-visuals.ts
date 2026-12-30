/** 图像属于渲染模型，不属于配置条目。同一个 main 配置里可以同时有两种模型。 */
interface PetVisual {
  id?: unknown;
  model?: unknown;
  assetRoot?: unknown;
}

export function isBichonPet(pet: PetVisual | null | undefined, entry = pet?.assetRoot): boolean {
  if (!pet) return false;
  if (pet.model != null) return pet.model === 'bichon';
  return pet.id === 'main' || pet.id === 'bichon' || entry === 'bichon';
}

// 只替换内置人设中的角色称谓，用户写的提示词和每只宠物的名字保持不变。
export function visualPrompt(prompt: string, pet: PetVisual): string {
  return isBichonPet(pet) ? prompt.replace(/^你是主人桌面上的Q版蓝发小女仆，/, '你是主人桌面上戴着红帽子和红围巾的小比熊犬，') : prompt;
}

// 文件名和通信协议沿用已有的配图键，菜单与模型只看到比熊的标题和描述。
const stickers = new Map<string, { label: string; desc: string }>([
  ['吃白饭的大肥鱼', { label: '等投喂', desc: '趴在饭碗旁等零食，适合蹭饭、休息和自嘲' }],
  ['大的要来啦', { label: '注意啦', desc: '竖起耳朵提醒主人，有大事、新进展' }],
  ['大的药来了', { label: '元气补给', desc: '开心蹦起，适合好消息、加油打气' }],
  ['要不直接骂他', { label: '我护着你', desc: '挺身护主，生气或替主人抱不平' }],
  ['死掉了', { label: '没电啦', desc: '累到打哈欠，适合累瘫、暂时做不到' }],
  ['深度睡眠', { label: '呼噜呼噜', desc: '下巴枕着前爪熟睡，适合困了、睡着、休息' }],
  ['大烧货', { label: '想了好久', desc: '歪头思考，适合慢慢想、算力消耗' }],
  ['先养着吧', { label: '陪着你', desc: '笑着蹭蹭，安慰、陪伴主人' }],
  ['吃饱饱摸肚子', { label: '吃饱啦', desc: '满足地舔鼻头，适合吃饱、收工' }],
  ['誓死践行开源精神', { label: '收到', desc: '抬爪保证，适合认真答应、立志' }],
  ['电死你', { label: '汪！有电', desc: '小狗身边冒出小闪电，适合调皮警告、玩笑' }],
  ['可爱', { label: '贴贴', desc: '戴红帽的小比熊卖萌，适合开心问候' }],
  ['token给妈妈保管', { label: '我来保管', desc: '伸爪帮主人管账、收好 token' }],
  ['假如给我三天多模态', { label: '让我看看', desc: '睁大眼睛好奇张望，适合渴望新能力' }],
  ['厉害了我的鲸', { label: '太棒啦', desc: '跳起来庆祝，适合夸奖、点赞' }],
  ['哦鲸鲸', { label: '嗯嗯', desc: '乖乖坐着听，适合应答、无语' }],
  ['压力一只大肥鱼', { label: '压力山大', desc: '有点委屈地冒汗，适合疲惫、压力大' }],
  ['黎曼猜想没证明喵', { label: '有点难', desc: '歪头想了想，适合碰到难题和求助' }],
  ['除了调情没啥用', { label: '会卖萌呀', desc: '红脸笑着撒娇，适合闲聊、逗趣' }],
  ['我不更新你们用什么', { label: '加把劲', desc: '认真低头努力，适合赶工、催更、版本发布' }],
  ['哪来的电脑病毒', { label: '警戒中', desc: '小狗警觉防备，适合拒绝、发现异常' }],
  ['鱼片有资源吗', { label: '想要嘛', desc: '满眼期待，适合请求、讨要东西' }],
  ['大师这个区是什么意思', { label: '咦', desc: '歪头发问，适合不明白、请教、疑惑' }],
  ['就骚了怎么滴吧', { label: '就这样汪', desc: '得意地笑，适合俏皮回嘴、开玩笑' }],
  ['完蛋了把黄油删了', { label: '闯祸了', desc: '耷拉耳朵认错，适合做错事、心虚' }],
  ['就一碗', { label: '再来一碗', desc: '兴奋地讨饭，适合想吃、还想要更多' }],
  ['Ciallo', { label: '嗨，汪', desc: '挥爪打招呼，适合元气开场' }],
]);

export function bichonSticker(name: string): { label: string; desc: string } | undefined {
  return stickers.get(name);
}
