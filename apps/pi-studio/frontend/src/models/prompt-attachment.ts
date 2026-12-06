export type PromptAttachmentKind = "file" | "folder";

export type PromptAttachment = {
  id: string;
  kind: PromptAttachmentKind;
  name: string;
  path: string;
};
