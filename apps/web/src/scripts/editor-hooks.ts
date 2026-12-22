/** Where the text editor and Design mode meet: they save the same page. */
export const hooks: {
  /** Runs before the page is saved, published or left. False: something could not be saved. */
  settle?: () => Promise<boolean>;
  /** Blocks were moved: editable pieces have new numbers (old number at each new place). */
  renumber?: (order: number[]) => void;
} = {};
