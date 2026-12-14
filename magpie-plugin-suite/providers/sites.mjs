export const SITES = Object.freeze({
  xingchi: Object.freeze({
    id: "xingchi",
    name: "星驰",
    baseUrl: "https://api.xingchiapi.com/v1",
    panelSite: "https://api.xingchiapi.com",
    website: "https://xingchiapi.com/",
    checkin: Object.freeze({ style: "panel", statusPath: "/api/v1/user/checkin", claimPath: "/api/v1/user/checkin" }),
  }),
  chatflowsai: Object.freeze({
    id: "chatflowsai",
    name: "ChatflowsAI",
    baseUrl: "https://ai.chatflowsai.com/v1",
    panelSite: "https://ai.chatflowsai.com",
    website: "https://ai.chatflowsai.com/checkin/",
    resetHour: 12,
    preferDashboard: true,
    checkin: Object.freeze({ style: "custom", statusPath: "/api/checkin/status", claimPath: "/api/checkin" }),
  }),
  omniai: Object.freeze({
    id: "omniai",
    name: "OmniAI",
    baseUrl: "https://sub.omniai.cc/v1",
    panelSite: "https://sub.omniai.cc",
    website: "https://sub.omniai.cc/checkin/",
    checkin: Object.freeze({ style: "custom", statusPath: "/api/checkin/status", claimPath: "/api/checkin" }),
  }),
  apifuli: Object.freeze({
    id: "apifuli",
    name: "Apifuli",
    baseUrl: "https://apifuli.com/v1",
    panelSite: "https://apifuli.com",
    checkin: Object.freeze({ style: "redeem", statusPath: "/api/v1/redeem/checkin", claimPath: "/api/v1/redeem/checkin" }),
  }),
  apikeyCasa: Object.freeze({
    id: "apikey-casa",
    name: "Apikey Casa",
    baseUrl: "https://apikey.casa/v1",
    panelSite: "https://apikey.casa",
    checkin: Object.freeze({ style: "redeem", statusPath: "/api/v1/redeem/checkin", claimPath: "/api/v1/redeem/checkin" }),
  }),
  qingxiang: Object.freeze({
    id: "qingxiang",
    name: "轻享 AI",
    baseUrl: "https://gogo.aiqingxiang.xyz/v1",
    panelSite: "https://gogo.aiqingxiang.xyz",
    preferDashboard: true,
    checkin: Object.freeze({ style: "signin", statusPath: "/api/v1/check-in/status", claimPath: "/api/v1/check-in" }),
  }),
  openminds: Object.freeze({
    id: "openminds",
    name: "OpenMinds",
    baseUrl: "https://openminds.one/v1",
    panelSite: "https://openminds.one",
    website: "https://openminds.one/custom/claim",
    preferDashboard: true,
    checkin: Object.freeze({ style: "claim", statusPath: "/claim/api/status", claimPath: "/claim/api/daily" }),
  }),
  agi: Object.freeze({
    id: "agi",
    name: "AGI",
    baseUrl: "https://api.duduplus.cv/v1",
    panelSite: "https://api.duduplus.cv",
    preferDashboard: true,
    checkin: null,
  }),
  keyruo: Object.freeze({
    id: "keyruo",
    name: "KEY RUO",
    baseUrl: "https://api.keyruo.com/v1",
    panelSite: "https://api.keyruo.com",
    preferDashboard: true,
    checkin: null,
  }),
})

// Browser destinations can differ from the fixed API origin (e.g. Xingchi).
export function panelUrl(site) {
  return site.website ?? `${site.panelSite}/`
}
