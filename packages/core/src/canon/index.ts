export * from './doc';
export {
  fillFacts,
  formatPrice,
  formatHours,
  hasBindings,
  bindings,
  textIn,
  normalize,
} from './render';
export { canonFindings, visibleWords, phraseRe, type CanonView } from './checks';
export { proposalSize, type CanonSite, type CanonChange, type EndedFacts } from './store';
export { withBusinessFacts, factLines } from './public';
export { collectFacts } from './collect';
