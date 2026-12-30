const pickerWords: Record<string, string> = {
  "Service suspended": "Serviço suspenso",
  "Invalid add-on response": "Resposta inválida do complemento",
  "Too many requests": "Demasiados pedidos",
  "Last stream error — {reason}": "Último erro de transmissão — {reason}",
  "Last catalog error — {reason}": "Último erro de catálogo — {reason}",
  "Last metadata error — {reason}": "Último erro de metadados — {reason}",
  "A source couldn't be reached": "Não foi possível acessar uma fonte",
  "{n} sources couldn't be reached": "Não foi possível acessar {n} fontes",
  "No source played": "Nenhuma fonte foi reproduzida",
  "Harbor tried the sources it found for {title}, and none of them played.":
    "O Harbor tentou as fontes que encontrou para {title}, e nenhuma foi reproduzida.",
  "No source starts by itself": "Nenhuma fonte inicia sozinha",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "O Harbor encontrou fontes para {title}, mas nenhuma que inicie sem perguntar. Você pode escolher uma.",
  "No addon has a source for {title}.": "Nenhum addon tem uma fonte para {title}.",
  "The filters dropped everything": "Os filtros eliminaram tudo",
  "Often it is one of these:": "Geralmente é um destes motivos:",
  "No debrid key is set up.": "Nenhuma chave debrid está configurada.",
  "Your debrid subscription may have expired.":
    "A assinatura do seu serviço de debrid pode ter expirado.",
  "Harbor needs at least one streaming source before it can play {title}.":
    "O Harbor precisa de pelo menos uma fonte de streaming para reproduzir {title}.",
  "Your Nuvio sign-in has expired. Its addons stay in use on this device until you sign out.":
    "Seu login no Nuvio expirou. Os addons dele continuam em uso neste dispositivo até você sair.",
  "Your Nuvio sign-in has expired. Sign in again in Settings.":
    "Seu login no Nuvio expirou. Entre novamente nas Configurações.",
  "No stream addon is installed.": "Nenhum addon de streaming está instalado.",
  "No addon in use can find sources for this title.":
    "Nenhum addon em uso consegue encontrar fontes para este título.",
  "The title is too new, and no source has it yet.":
    "O título é muito novo, e nenhuma fonte o tem ainda.",
  "Open the source list": "Abrir a lista de fontes",
  "Searching streams": "Procurando streams",
  "Real-Debrid, TorBox, AllDebrid and Premiumize all have short outages in which they send no links. Wait a few minutes and try again, or look at the status page of your service.":
    "Real-Debrid, TorBox, AllDebrid e Premiumize têm, às vezes, breves interrupções em que não enviam links. Espere alguns minutos e tente de novo, ou veja a página de status do seu serviço.",
  "Auto-play peer-to-peer sources from now on":
    "Reproduzir fontes peer-to-peer automaticamente a partir de agora",
  "Stream via P2P": "Reproduzir via P2P",
  "Back to sources": "Voltar às fontes",
  "Your debrid had a problem with this torrent. Pick a different source or try again.":
    "Seu serviço debrid teve um problema com este torrent. Escolha outra fonte ou tente de novo.",
  "Your debrid couldn't produce a playable link for this file. Pick a different source or try again.":
    "Seu serviço debrid não conseguiu gerar um link reproduzível para este arquivo. Escolha outra fonte ou tente de novo.",
  "blocked by the network policy": "bloqueado pela política de rede",
  "timed out": "tempo esgotado",
  "returned an error": "retornou um erro",
  "couldn't be reached": "não foi possível acessar",
  "Sources unavailable": "Fontes indisponíveis",
  "The service refused the request, so there was nothing for the plugin to return.":
    "O serviço recusou a solicitação, então o plugin não tinha nada para retornar.",
  "Torrents are disabled in settings. Uncached streams will not play unless they come from a debrid service or a direct link.":
    "Os torrents estão desativados nas configurações. Streams fora do cache só serão reproduzidos se vierem de um serviço debrid ou de um link direto.",
  "Switch quality": "Mudar a qualidade",
  "Quality labels come from addons": "As etiquetas de qualidade vêm dos addons",
  "The resolution is what the addon says it is, and some addons are wrong. 1080p or 4K on a film that is still in cinemas is often a recording from the cinema. Harbor ranks clear mismatches lower. If the first source looks odd, pick another one from the list.":
    "A resolução é a que o addon informa, e alguns erram. 1080p ou 4K em um filme que ainda está nos cinemas costuma ser uma gravação feita no cinema. O Harbor coloca mais abaixo as que claramente não batem. Se a primeira fonte parecer estranha, escolha outra na lista.",
  "{name} could not be reached": "Não foi possível acessar {name}",
  "Harbor cannot tell whether this title has sources. Try again in a moment.":
    "O Harbor não sabe se este título tem fontes. Tente de novo em um instante.",
  "Still waiting for {names}": "Ainda aguardando {names}",
  "wrong title": "título errado",
  "Cam Recording": "Gravação no cinema",
  "Standard Def": "Definição padrão",
  "Theater Capture": "Captura no cinema",
  "Show {language} only": "Mostrar só {language}",
  "{language} only · +{n}": "Só {language} · +{n}",
};

export default pickerWords;
