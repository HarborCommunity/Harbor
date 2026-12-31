const pickerWords: Record<string, string> = {
  "Service suspended": "服务已暂停",
  "Invalid add-on response": "插件返回的响应无效",
  "Too many requests": "请求过多",
  "Last stream error — {reason}": "最近的播放源错误 — {reason}",
  "Last catalog error — {reason}": "最近的目录错误 — {reason}",
  "Last metadata error — {reason}": "最近的元数据错误 — {reason}",
  "A source couldn't be reached": "无法连接到一个来源",
  "{n} sources couldn't be reached": "无法连接到 {n} 个来源",
  "No source played": "没有来源可以播放",
  "Harbor tried the sources it found for {title}, and none of them played.":
    "Harbor 已尝试为 {title} 找到的来源，但都无法播放。",
  "No source starts by itself": "没有会自动开始的来源",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "Harbor 找到了 {title} 的来源，但没有一个会在不询问的情况下开始播放。你可以自己选择一个。",
  "No addon has a source for {title}.": "没有插件提供 {title} 的来源。",
  "The filters dropped everything": "筛选已排除所有结果",
  "Often it is one of these:": "常见原因有：",
  "No debrid key is set up.": "尚未设置 Debrid 密钥。",
  "Your debrid subscription may have expired.": "你的 Debrid 订阅可能已过期。",
  "Harbor needs at least one streaming source before it can play {title}.":
    "Harbor 至少需要一个流媒体源才能播放 {title}。",
  "Your Nuvio sign-in has expired. Its addons stay in use on this device until you sign out.":
    "你的 Nuvio 登录已过期。在你退出登录之前，其插件会继续在此设备上使用。",
  "Your Nuvio sign-in has expired. Sign in again in Settings.":
    "你的 Nuvio 登录已过期。请在“设置”中重新登录。",
  "No stream addon is installed.": "未安装视频流插件。",
  "No addon in use can find sources for this title.": "正在使用的插件都无法查找此内容的来源。",
  "The title is too new, and no source has it yet.": "此条目太新，还没有任何来源。",
  "Open the source list": "打开来源列表",
  "Searching streams": "正在搜索视频流",
  "Real-Debrid, TorBox, AllDebrid and Premiumize all have short outages in which they send no links. Wait a few minutes and try again, or look at the status page of your service.":
    "Real-Debrid、TorBox、AllDebrid 和 Premiumize 有时会短暂中断，期间不提供链接。请等待几分钟后重试，或查看你所用服务的状态页面。",
  "Auto-play peer-to-peer sources from now on": "今后自动播放 P2P 来源",
  "Stream via P2P": "通过 P2P 播放",
  "Back to sources": "返回来源列表",
  "Your debrid had a problem with this torrent. Pick a different source or try again.":
    "你的 Debrid 服务处理此种子时出现问题。请选择其他来源或重试。",
  "Your debrid couldn't produce a playable link for this file. Pick a different source or try again.":
    "你的 Debrid 服务无法为此文件提供可播放的链接。请选择其他来源或重试。",
  "blocked by the network policy": "被网络策略阻止",
  "timed out": "已超时",
  "returned an error": "返回错误",
  "couldn't be reached": "无法连接",
  "Sources unavailable": "来源不可用",
  "The service refused the request, so there was nothing for the plugin to return.":
    "该服务拒绝了请求，因此插件没有可返回的内容。",
  "Torrents are disabled in settings. Uncached streams will not play unless they come from a debrid service or a direct link.":
    "种子已在设置中停用。未缓存的视频流只有来自 Debrid 服务或直接链接时才能播放。",
  "Switch quality": "切换画质",
  "Quality labels come from addons": "画质标签由插件提供",
  "The resolution is what the addon says it is, and some addons are wrong. 1080p or 4K on a film that is still in cinemas is often a recording from the cinema. Harbor ranks clear mismatches lower. If the first source looks odd, pick another one from the list.":
    "分辨率以插件提供的为准，而有些插件会标错。仍在影院上映的电影若标为 1080p 或 4K，往往是影院偷录版。Harbor 会把明显不符的来源排得更靠后。如果第一个来源看起来不对，请从列表中选择另一个。",
  "{name} could not be reached": "无法连接到 {name}",
  "Harbor cannot tell whether this title has sources. Try again in a moment.":
    "Harbor 无法确定此条目是否有来源。请稍后重试。",
  "Still waiting for {names}": "仍在等待 {names}",
  "wrong title": "条目不符",
  "Cam Recording": "影院偷录",
  "Standard Def": "标清",
  "Theater Capture": "影院录制",
  "Show {language} only": "只显示 {language}",
  "{language} only · +{n}": "仅 {language} · +{n}",
};

export default pickerWords;
