export * from './doc';
export { fillFacts, formatPrice, formatHours, hasBindings, bindings, textIn } from './render';
export { canonFindings, visibleWords, normalize, phraseRe, type CanonView } from './checks';
export { proposalSize, type CanonSite, type CanonChange, type EndedFacts } from './store';
export { withBusinessFacts, factLines } from './public';
export { collectFacts } from './collect';
