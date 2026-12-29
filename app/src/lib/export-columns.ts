/**
 * Per-corpus CSV column maps for dataset export.
 *
 * Each map mirrors the columns the corresponding spoke's results table shows,
 * plus the audit identifiers (ids, canonical source URLs) that make the export
 * useful as a dataset. Litigation's dynamic annotation/verdict columns are
 * appended at the call site (they depend on the operation that produced the
 * page); the base columns live here.
 */
import type { CsvColumn } from './export-csv'
import type {
  EacDocumentDisplayRow,
  BookDisplayRow,
  CaseDisplayRow,
  CfrSectionDisplayRow,
  ClemencyGrantDisplayRow,
  CongressBillDisplayRow,
  CongressCollection,
  CongressHearingDisplayRow,
  CongressLawDisplayRow,
  CongressRecordDisplayRow,
  CongressTestimonyDisplayRow,
  CommentaryDisplayRow,
  FbiDocumentDisplayRow,
  FrDocumentDisplayRow,
  FrusDocumentDisplayRow,
  LawfareArticleDisplayRow,
  OlcOpinionDisplayRow,
  PresidentialDocumentDisplayRow,
  SanctionsEntityDisplayRow,
  SanctionsGuidanceDisplayRow,
  StateCodeSectionDisplayRow,
  UscSectionDisplayRow,
} from '@lawfare/ragtime-client'

export const LITIGATION_BASE_COLUMNS: CsvColumn<CaseDisplayRow>[] = [
  { header: 'cl_id', value: (r) => r.cl_id },
  { header: 'case_name', value: (r) => r.case_name },
  { header: 'docket_number', value: (r) => r.docket_number },
  { header: 'court', value: (r) => r.court },
  { header: 'date_filed', value: (r) => r.date_filed },
  { header: 'date_terminated', value: (r) => r.date_terminated },
  { header: 'judge', value: (r) => r.judge },
  { header: 'nature_of_suit', value: (r) => r.nature_of_suit },
  { header: 'cause', value: (r) => r.cause },
  { header: 'entry_count', value: (r) => r.entry_count },
  { header: 'courtlistener_url', value: (r) => r.cl_url },
]

export const USC_COLUMNS: CsvColumn<UscSectionDisplayRow>[] = [
  { header: 'citation', value: (r) => r.citation },
  { header: 'heading', value: (r) => r.heading },
  { header: 'title_num', value: (r) => r.title_num },
  { header: 'title_name', value: (r) => r.title_name },
  { header: 'section_identifier', value: (r) => r.section_identifier },
  { header: 'is_positive_law', value: (r) => r.is_positive_law },
  { header: 'status', value: (r) => r.status },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

/** USC_COLUMNS, and where each row matched when the search said: a row found
 *  only in a note must not pass for the statute in the export either. */
export function uscColumns(rows: readonly UscSectionDisplayRow[]): CsvColumn<UscSectionDisplayRow>[] {
  if (!rows.some((r) => r.matched_in)) return USC_COLUMNS
  return [...USC_COLUMNS, { header: 'matched_in', value: (r) => r.matched_in }]
}

export const CFR_COLUMNS: CsvColumn<CfrSectionDisplayRow>[] = [
  { header: 'citation', value: (r) => r.citation },
  { header: 'heading', value: (r) => r.heading },
  { header: 'title_num', value: (r) => r.title_num },
  { header: 'title_name', value: (r) => r.title_name },
  { header: 'section_identifier', value: (r) => r.section_identifier },
  { header: 'reserved', value: (r) => r.reserved },
  { header: 'source', value: (r) => r.source },
  { header: 'up_to_date_as_of', value: (r) => r.up_to_date_as_of },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const OLC_COLUMNS: CsvColumn<OlcOpinionDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'author', value: (r) => r.author },
  { header: 'date_issued', value: (r) => r.date_issued },
  { header: 'source', value: (r) => r.source },
  { header: 'source_url_doj', value: (r) => r.source_url_doj },
  { header: 'source_url_knight', value: (r) => r.source_url_knight },
  { header: 'page_count', value: (r) => r.page_count },
  { header: 'ocr_quality', value: (r) => r.ocr_quality },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const LAWFARE_COLUMNS: CsvColumn<LawfareArticleDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'authors', value: (r) => r.author_names.join('; ') },
  { header: 'published_date', value: (r) => r.published_date },
  { header: 'content_type', value: (r) => r.content_type },
  { header: 'series', value: (r) => r.series },
  { header: 'topics', value: (r) => r.topic_names.join('; ') },
  { header: 'canonical_url', value: (r) => r.canonical_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const COMMENTARY_COLUMNS: CsvColumn<CommentaryDisplayRow>[] = [
  { header: 'publication', value: (r) => r.publication },
  { header: 'title', value: (r) => r.title },
  { header: 'authors', value: (r) => (r.authors ?? []).join('; ') },
  { header: 'published_date', value: (r) => r.published_date },
  { header: 'post_type', value: (r) => r.post_type },
  { header: 'series', value: (r) => r.series },
  { header: 'topics', value: (r) => (r.topic_names ?? []).join('; ') },
  { header: 'source_url', value: (r) => r.source_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const FRUS_COLUMNS: CsvColumn<FrusDocumentDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'doc_date', value: (r) => r.doc_date },
  { header: 'volume_id', value: (r) => r.volume_id },
  { header: 'place_name', value: (r) => r.place_name },
  { header: 'classification', value: (r) => r.classification },
  { header: 'source_url', value: (r) => r.source_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const PRESIDENTIAL_COLUMNS: CsvColumn<PresidentialDocumentDisplayRow>[] = [
  { header: 'citation', value: (r) => r.display_citation },
  { header: 'title', value: (r) => r.title },
  { header: 'doc_type', value: (r) => r.doc_type },
  { header: 'president', value: (r) => r.president_name },
  { header: 'signing_date', value: (r) => r.signing_date },
  { header: 'publication_date', value: (r) => r.publication_date },
  { header: 'fr_citation', value: (r) => r.fr_citation },
  { header: 'eo_number', value: (r) => r.eo_number },
  { header: 'proclamation_number', value: (r) => r.proclamation_number },
  { header: 'agencies', value: (r) => (r.agencies ?? []).join('; ') },
  { header: 'text_quality', value: (r) => r.text_quality },
  { header: 'federalregister_url', value: (r) => r.html_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const FR_COLUMNS: CsvColumn<FrDocumentDisplayRow>[] = [
  { header: 'fr_citation', value: (r) => r.fr_citation },
  { header: 'title', value: (r) => r.title },
  { header: 'doc_type', value: (r) => r.doc_type },
  { header: 'document_number', value: (r) => r.document_number },
  { header: 'agencies', value: (r) => (r.agency_names ?? []).join('; ') },
  { header: 'significant', value: (r) => r.significant },
  { header: 'rin', value: (r) => (r.regulation_id_numbers ?? []).join('; ') },
  { header: 'publication_date', value: (r) => r.publication_date },
  { header: 'effective_on', value: (r) => r.effective_on },
  { header: 'comments_close_on', value: (r) => r.comments_close_on },
  { header: 'federalregister_url', value: (r) => r.html_url },
  { header: 'pdf_url', value: (r) => r.pdf_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

/** FBI Records: no date columns exist (doc_date NULL corpus-wide); the
 * provenance trio (provenance / wayback_timestamp / original_url) makes the
 * removed-from-the-Vault story auditable in the exported dataset. Both the
 * display collection and the raw stored value ride along — the raw value is
 * what round-trips into a filter. */
export const FBI_COLUMNS: CsvColumn<FbiDocumentDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'collection', value: (r) => r.collection_display ?? r.collection },
  { header: 'collection_raw', value: (r) => r.collection },
  { header: 'part_label', value: (r) => r.part_label },
  { header: 'provenance', value: (r) => r.provenance },
  { header: 'wayback_timestamp', value: (r) => r.wayback_timestamp },
  { header: 'original_url', value: (r) => r.original_url },
  { header: 'ocr_quality', value: (r) => r.ocr_quality },
  { header: 'page_count', value: (r) => r.page_count },
  { header: 'vault_url', value: (r) => r.source_url },
  { header: 'pdf_url', value: (r) => r.pdf_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

/** EAC documents. Only what the results list shows: a link-only row has no
 * text to export, and its date/file type arrive empty from /filter today. */
export const EAC_COLUMNS: CsvColumn<EacDocumentDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'author_group', value: (r) => r.author_group },
  { header: 'shown_as', value: (r) => (r.display === 'full' ? 'full' : 'link_only') },
  { header: 'posted_on_eac_gov', value: (r) => r.posted_date },
  { header: 'file_type', value: (r) => r.file_type },
  { header: 'folder', value: (r) => r.folder },
  { header: 'eac_gov_url', value: (r) => r.source_url },
  { header: 'id', value: (r) => r.id },
]

/** State code sections. Status, the section a rule moved to and the
 * temporary-text flag ride in every row, so an export never drops the flags
 * the page shows. */
export const STATE_CODES_COLUMNS: CsvColumn<StateCodeSectionDisplayRow>[] = [
  { header: 'jurisdiction', value: (r) => r.member },
  { header: 'citation', value: (r) => r.citation },
  { header: 'section', value: (r) => r.section_identifier },
  { header: 'heading', value: (r) => r.heading },
  { header: 'status', value: (r) => r.status },
  { header: 'recodified_to', value: (r) => r.recodified_to },
  { header: 'has_temporary_text', value: (r) => (r.has_temporary_text ? 'yes' : 'no') },
  { header: 'applicable_on', value: (r) => r.applicable_on },
  { header: 'title_num', value: (r) => r.title_num },
  { header: 'title_name', value: (r) => r.title_name },
  { header: 'chapter', value: (r) => r.chapter },
  { header: 'law_reflected_through', value: (r) => r.codified_date },
  { header: 'id', value: (r) => r.id },
]

/** Book catalogue records. `count_is_floor` rides in the CSV meta, not here:
 * a row is a record, and a record is exact. loc_permalink is rebuilt from the
 * LCCN so every exported row is checkable against LC's live catalogue. */
export const BOOKS_COLUMNS: CsvColumn<BookDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'subtitle', value: (r) => r.subtitle },
  { header: 'authors', value: (r) => (r.authors ?? []).join('; ') },
  { header: 'publisher', value: (r) => r.publisher },
  { header: 'pub_date', value: (r) => r.pub_date },
  { header: 'pub_year', value: (r) => r.pub_date_normalized },
  { header: 'edition', value: (r) => r.edition },
  { header: 'page_count', value: (r) => r.page_count },
  { header: 'language', value: (r) => r.language },
  { header: 'classification', value: (r) => r.classification },
  { header: 'subjects', value: (r) => (r.subject_strings ?? []).join('; ') },
  { header: 'series', value: (r) => (r.series ?? []).join('; ') },
  { header: 'isbn', value: (r) => (r.isbn ?? []).join('; ') },
  { header: 'lccn', value: (r) => r.lccn_normalized ?? r.lccn },
  { header: 'loc_permalink', value: (r) => (r.lccn_normalized ? `https://lccn.loc.gov/${r.lccn_normalized}` : null) },
  { header: 'work_cluster_key', value: (r) => r.work_cluster_key },
  { header: 'id', value: (r) => r.id },
]

/** Sanctions entities: the publish_date column is deliberately headed
 * `list_publish_date` — it is the copy's freshness stamp (one value
 * corpus-wide), NOT a designation date, and the exported dataset should not
 * invite that misreading. ofac_uid makes every row auditable against OFAC's
 * own Sanctions List Search. */
export const SANCTIONS_ENTITY_COLUMNS: CsvColumn<SanctionsEntityDisplayRow>[] = [
  { header: 'primary_name', value: (r) => r.primary_name },
  { header: 'entity_type', value: (r) => r.entity_type },
  { header: 'aliases', value: (r) => (r.aliases ?? []).join('; ') },
  { header: 'programs', value: (r) => (r.programs ?? []).join('; ') },
  { header: 'eo_numbers', value: (r) => (r.eo_numbers ?? []).join('; ') },
  { header: 'list_type', value: (r) => r.list_type },
  { header: 'list_publish_date', value: (r) => r.publish_date },
  { header: 'ofac_uid', value: (r) => r.ofac_uid },
  { header: 'id', value: (r) => r.id },
]

/** OFAC guidance: 31 docs have no issued_date — the empty cell is the honest
 * value. source_url is the ofac.treasury.gov original. */
export const SANCTIONS_GUIDANCE_COLUMNS: CsvColumn<SanctionsGuidanceDisplayRow>[] = [
  { header: 'title', value: (r) => r.title },
  { header: 'guidance_type', value: (r) => r.guidance_type },
  { header: 'guidance_number', value: (r) => r.guidance_number },
  { header: 'programs', value: (r) => (r.programs ?? []).join('; ') },
  { header: 'eo_numbers', value: (r) => (r.eo_numbers ?? []).join('; ') },
  { header: 'issued_date', value: (r) => r.issued_date },
  { header: 'ocr_quality', value: (r) => r.ocr_quality },
  { header: 'source_url', value: (r) => r.source_url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const CONGRESS_LAWS_COLUMNS: CsvColumn<CongressLawDisplayRow>[] = [
  { header: 'pl_number', value: (r) => r.pl_number },
  { header: 'title', value: (r) => r.title },
  { header: 'law_kind', value: (r) => r.law_kind },
  { header: 'congress', value: (r) => r.congress },
  { header: 'approved_date', value: (r) => r.approved_date },
  { header: 'statute_citation', value: (r) => r.statute_citation },
  { header: 'provenance', value: (r) => r.provenance },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const CONGRESS_BILLS_COLUMNS: CsvColumn<CongressBillDisplayRow>[] = [
  { header: 'source_key', value: (r) => r.source_key },
  { header: 'congress', value: (r) => r.congress },
  { header: 'bill_type', value: (r) => r.bill_type },
  { header: 'bill_number', value: (r) => r.bill_number },
  { header: 'title', value: (r) => r.title },
  { header: 'origin_chamber', value: (r) => r.origin_chamber },
  { header: 'sponsors', value: (r) => (r.sponsor_names ?? []).join('; ') },
  { header: 'cosponsor_count', value: (r) => r.cosponsor_count },
  { header: 'committees', value: (r) => (r.committee_names ?? []).join('; ') },
  { header: 'policy_area', value: (r) => r.policy_area },
  { header: 'introduced_date', value: (r) => r.introduced_date },
  { header: 'latest_action_date', value: (r) => r.latest_action_date },
  { header: 'latest_action_text', value: (r) => r.latest_action_text },
  { header: 'became_law', value: (r) => r.became_law },
  { header: 'law_refs', value: (r) => (r.law_refs ?? []).join('; ') },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const CONGRESS_HEARINGS_COLUMNS: CsvColumn<CongressHearingDisplayRow>[] = [
  { header: 'source_key', value: (r) => r.source_key },
  { header: 'title', value: (r) => r.title },
  { header: 'congress', value: (r) => r.congress },
  { header: 'chamber', value: (r) => r.chamber },
  { header: 'held_date', value: (r) => r.held_date },
  { header: 'committees', value: (r) => (r.committee_names ?? []).join('; ') },
  { header: 'witnesses', value: (r) => (r.witness_names ?? []).join('; ') },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const CONGRESS_RECORD_COLUMNS: CsvColumn<CongressRecordDisplayRow>[] = [
  { header: 'source_key', value: (r) => r.source_key },
  { header: 'title', value: (r) => r.title },
  { header: 'granule_class', value: (r) => r.granule_class },
  { header: 'record_date', value: (r) => r.record_date },
  { header: 'member_count', value: (r) => (r.member_names ?? []).length },
  { header: 'bill_refs', value: (r) => (r.bill_refs ?? []).join('; ') },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

export const CONGRESS_TESTIMONY_COLUMNS: CsvColumn<CongressTestimonyDisplayRow>[] = [
  { header: 'source_key', value: (r) => r.source_key },
  { header: 'witness', value: (r) => r.witness },
  { header: 'doc_type', value: (r) => r.doc_type },
  { header: 'congress', value: (r) => r.congress },
  { header: 'committee_code', value: (r) => r.committee_code },
  { header: 'statement_date', value: (r) => r.statement_date },
  { header: 'url', value: (r) => r.url },
  { header: 'text_length', value: (r) => r.text_length },
  { header: 'id', value: (r) => r.id },
]

/** Congress exports are keyed by the active collection — five row shapes
 * share one spoke, so the shell looks the column set up at download time. */
export const CONGRESS_COLUMNS_BY_COLLECTION: {
  [C in CongressCollection]: readonly CsvColumn<never>[]
} = {
  laws: CONGRESS_LAWS_COLUMNS,
  bills: CONGRESS_BILLS_COLUMNS,
  hearings: CONGRESS_HEARINGS_COLUMNS,
  record: CONGRESS_RECORD_COLUMNS,
  testimony: CONGRESS_TESTIMONY_COLUMNS,
}

export const CLEMENCY_COLUMNS: CsvColumn<ClemencyGrantDisplayRow>[] = [
  { header: 'recipient', value: (r) => r.person_name },
  { header: 'clemency_type', value: (r) => r.clemency_type },
  { header: 'president', value: (r) => r.president_name },
  { header: 'grant_date', value: (r) => r.grant_date },
  { header: 'district', value: (r) => r.district },
  { header: 'offense', value: (r) => r.offense },
  { header: 'topic', value: (r) => r.topic },
  { header: 'relationship', value: (r) => r.relationship },
  { header: 'provenance', value: (r) => r.provenance },
  { header: 'has_reoffended', value: (r) => r.has_reoffended },
  { header: 'forgiven_amount', value: (r) => r.forgiven_amount },
  { header: 'warrant_url', value: (r) => r.warrant_url },
  { header: 'pardon_id', value: (r) => r.pardon_id },
]
