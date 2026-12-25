// The question before a title is removed from AniList or MyAnimeList.
const listRemoval: Record<string, string> = {
  "Remove from {service}?": "{service}から削除しますか？",
  "{service} keeps your progress, score and notes in the list entry. Removing it deletes them too.":
    "{service}では、進捗、スコア、メモがリストの項目に保存されています。項目を削除すると、これらも削除されます。",
};

export default listRemoval;
