/** Test helper: a complete PostDTO with every field set, so a new field breaks one place only. */
import type { PostDTO } from "./types";

export function makePost(over: Partial<PostDTO> = {}): PostDTO {
  return {
    id: "p1",
    url: "https://pantip.com/topic/1",
    platform: "pantip",
    kind: "post",
    answerable: true,
    title: "หัวข้อ",
    description: null,
    domain: "pantip.com",
    commentHint: 20,
    selected: true,
    workStatus: "todo",
    assignee: null,
    note: null,
    ranks: [
      { searchId: "s1", keyword: "ครีมกันแดด", rank: 4 },
      { searchId: "s2", keyword: "sunscreen", rank: 2 },
    ],
    commentStatus: "none",
    commentError: null,
    commentReadAt: null,
    commentReadCount: 0,
    commentTotal: null,
    commenters: null,
    mentions: { competitors: [], own: null },
    score: 55,
    scoreProvisional: true,
    replyStatus: "none",
    replyError: null,
    suggestedReply: null,
    finalReply: null,
    replyLink: null,
    imageStatus: "none",
    imageError: null,
    imageId: null,
    ...over,
  };
}
