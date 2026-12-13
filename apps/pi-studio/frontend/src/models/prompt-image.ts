export type PromptImage = {
  id: string;
  /** File name the tooltip and the stored file use. */
  name: string;
  /** Media type of the encoded bytes, such as image/png. */
  mime: string;
  /** Size of the encoded bytes. */
  bytes: number;
  width: number;
  height: number;
  /** Base64 of the encoded bytes, without a data URL prefix. */
  data: string;
};

/** One image as the Go backend stores it. */
export type PromptImageInput = {
  name: string;
  mime: string;
  data: string;
};
