export * from "./schema.js";
export { COMMANDER_OPPONENTS, COMMANDER_PLAYERS } from "./table.js";
export {
  OTAG_EVENTS,
  OTAG_EVENT_TO_VERB,
  loadOtagSemantics,
  unclassifiedSlugs,
  type OtagEvent,
  type OtagRole,
  type OtagUse,
  type SlugSemantics,
} from "./otags/semantics.js";
export { loadFunctionalOtags, loadDescriptorOtags } from "./otags/functional.js";
export { DERIVE_VERSION, INERT_VERBS, deriveAbilities, deriveAbilitiesOf, deriveCardTags, type DeriveInput } from "./derive/derive.js";
export { deriveScopeFilter, notBannedFilter, bannedOracleIds, withoutBanned } from "./derive-scope.js";
export { emblemRecipient, GETS_AN_EMBLEM, hasEmblemPart, isEmblemPart } from "./emblem.js";
export { CARD_TYPES, UMBRELLA_TYPES, parseSubject } from "./derive/subject.js";
export { canonicalize, canonicalClause, type Action, type ClauseRecord } from "./canonicalize.js";
export { segment, type Clause } from "./segment.js";
export {
  validateClauses, rejections,
  type ClauseViolation, type ViolationKind,
} from "./validate-clauses.js";
export {
  segmentHash, needsNormalize, needsDerive, carriesOther, disagreesOnType, ensureClauseIndexes,
  CLAUSES_COLLECTION, DERIVED_COLLECTION,
  type CardClausesDoc, type DerivedTagsDoc,
} from "./clause-store.js";
export { readCensusRecords, type CensusDb, type CensusRecordsOf } from "./census-records.js";
export {
  createTagsLookup, composeTagsLookup, resolveTagsSource,
  type TagsSource, type TagsReader,
} from "./tags-lookup.js";

export { SUBTYPES, LAND_SUBTYPES, SUBTYPE_TYPES, joinMultiWordSubtypes } from "./derive/subtypes.js";
export { extractCharacteristics } from "./characteristics.js";
export { attachMeldResult, clauseTexts, deriveInputOf, grantedTokenClauses, meldResultName } from "./derive-input.js";
export { grammarClauseRecords, type GrammarRecords } from "./grammar/clause-record.js";
export { deriveDiff, lostClaims } from "./grammar/derive-diff.js";
