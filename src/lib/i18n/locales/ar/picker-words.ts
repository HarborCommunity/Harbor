const pickerWords: Record<string, string> = {
  "Service suspended": "الخدمة موقوفة",
  "Invalid add-on response": "استجابة الإضافة غير صالحة",
  "Too many requests": "طلبات كثيرة جدًا",
  "Last stream error — {reason}": "آخر خطأ في البث — {reason}",
  "Last catalog error — {reason}": "آخر خطأ في الكتالوج — {reason}",
  "Last metadata error — {reason}": "آخر خطأ في البيانات الوصفية — {reason}",
  "A source couldn't be reached": "تعذّر الوصول إلى أحد المصادر",
  "{n} sources couldn't be reached": "عدد المصادر التي تعذّر الوصول إليها: {n}",
  "No source played": "لم يعمل أي مصدر",
  "Harbor tried the sources it found for {title}, and none of them played.":
    "جرّب Harbor المصادر التي وجدها لـ {title}، ولم يعمل أيٌّ منها.",
  "No source starts by itself": "لا يوجد مصدر يبدأ تلقائيًا",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "وجد Harbor مصادر لـ {title}، لكن ليس بينها ما يشغّله دون سؤال. يمكنك اختيار مصدر بنفسك.",
  "No addon has a source for {title}.": "لا توجد إضافة لديها مصدر لـ {title}.",
  "The filters dropped everything": "الفلاتر تجاهلت كل شيء",
  "Often it is one of these:": "غالبًا ما يكون السبب أحد هذه الأمور:",
  "No debrid key is set up.": "لم يتم إعداد أي مفتاح debrid.",
  "Your debrid subscription may have expired.": "ربما انتهت صلاحية اشتراكك في خدمة debrid.",
  "Harbor needs at least one streaming source before it can play {title}.":
    "يحتاج Harbor إلى مصدر بث واحد على الأقل لتشغيل {title}.",
  "Your Nuvio sign-in has expired. Its addons stay in use on this device until you sign out.":
    "انتهت صلاحية تسجيل دخولك إلى Nuvio. تبقى إضافاته مستخدمة على هذا الجهاز حتى تسجّل الخروج.",
  "Your Nuvio sign-in has expired. Sign in again in Settings.":
    "انتهت صلاحية تسجيل دخولك إلى Nuvio. سجّل الدخول من جديد في الإعدادات.",
  "No stream addon is installed.": "لا توجد إضافة بث مثبّتة.",
  "No addon in use can find sources for this title.":
    "لا توجد إضافة مستخدمة يمكنها العثور على مصادر لهذا العنوان.",
  "The title is too new, and no source has it yet.":
    "هذا العنوان جديد جدًا، ولا يتوفر في أي مصدر بعد.",
  "Open the source list": "فتح قائمة المصادر",
  "Searching streams": "جارٍ البحث عن مصادر البث",
  "Real-Debrid, TorBox, AllDebrid and Premiumize all have short outages in which they send no links. Wait a few minutes and try again, or look at the status page of your service.":
    "تمرّ خدمات Real-Debrid وTorBox وAllDebrid وPremiumize أحيانًا بانقطاعات قصيرة لا ترسل خلالها روابط. انتظر بضع دقائق وحاول مجددًا، أو راجع صفحة حالة الخدمة التي تستخدمها.",
  "Auto-play peer-to-peer sources from now on": "تشغيل مصادر peer-to-peer تلقائيًا من الآن فصاعدًا",
  "Stream via P2P": "تشغيل عبر P2P",
  "Back to sources": "العودة إلى المصادر",
  "Your debrid had a problem with this torrent. Pick a different source or try again.":
    "واجهت خدمة debrid مشكلة مع هذا التورنت. اختر مصدرًا آخر أو حاول مجددًا.",
  "Your debrid couldn't produce a playable link for this file. Pick a different source or try again.":
    "لم تتمكن خدمة debrid من توفير رابط قابل للتشغيل لهذا الملف. اختر مصدرًا آخر أو حاول مجددًا.",
  "blocked by the network policy": "محظور بواسطة سياسة الشبكة",
  "timed out": "انتهت المهلة",
  "returned an error": "أعاد خطأً",
  "couldn't be reached": "تعذّر الوصول",
  "Sources unavailable": "المصادر غير متاحة",
  "The service refused the request, so there was nothing for the plugin to return.":
    "رفضت الخدمة الطلب، لذلك لم يكن لدى المكوّن ما يعيده.",
  "Torrents are disabled in settings. Uncached streams will not play unless they come from a debrid service or a direct link.":
    "التورنت معطّل في الإعدادات. لن تعمل المصادر غير المخزّنة مؤقتًا إلا إذا جاءت من خدمة debrid أو من رابط مباشر.",
  "Switch quality": "تبديل الجودة",
  "Quality labels come from addons": "تأتي علامات الجودة من الإضافات",
  "The resolution is what the addon says it is, and some addons are wrong. 1080p or 4K on a film that is still in cinemas is often a recording from the cinema. Harbor ranks clear mismatches lower. If the first source looks odd, pick another one from the list.":
    "الدقة هي ما تذكره الإضافة، وبعض الإضافات يخطئ. دقة 1080p أو 4K لفيلم ما زال في دور السينما تكون غالبًا تسجيلًا من داخل السينما. يضع Harbor المصادر غير المطابقة بوضوح في مرتبة أدنى. إذا بدا المصدر الأول غريبًا، فاختر مصدرًا آخر من القائمة.",
  "{name} could not be reached": "تعذّر الوصول إلى {name}",
  "Harbor cannot tell whether this title has sources. Try again in a moment.":
    "لا يستطيع Harbor معرفة ما إذا كانت لهذا العنوان مصادر. حاول مجددًا بعد قليل.",
  "Still waiting for {names}": "ما زلنا ننتظر {names}",
  "wrong title": "عنوان خاطئ",
  "Cam Recording": "تسجيل من السينما",
  "Standard Def": "دقة عادية",
  "Theater Capture": "تصوير من السينما",
  "Show {language} only": "إظهار {language} فقط",
  "{language} only · +{n}": "{language} فقط · +{n}",
};

export default pickerWords;
