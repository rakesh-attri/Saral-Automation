/**
 * A Lightning-shaped record page for unit tests (M12a-5): our own minimal stand-in for the
 * highlights panel (title in the `primaryField` slot, highlights fields with their label in a
 * shadow root), an actions ribbon, a path, record tabs and a related list card. Not copied from
 * Salesforce; the shapes follow what the locators look for.
 */
export const RECORD_PAGE = `<!doctype html><html><body>
<script>
  customElements.define('records-highlights2', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<div class="slds-page-header slds-page-header_record-home"><h1><slot name="primaryField"></slot></h1>' +
        '<div class="actions"><slot name="actions"></slot></div>' +
        '<div class="secondaryFields"><slot name="secondaryFields"></slot></div></div>';
    }
  });
  customElements.define('records-highlights-details-item', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<div><p class="slds-text-title" title="' + this.dataset.label + '">' + this.dataset.label +
        '</p><p class="fieldComponent"><slot></slot></p></div>';
    }
  });
  customElements.define('lightning-formatted-name', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML = '<span>' + this.dataset.value + '</span>';
    }
  });
</script>
<div class="oneContent active">
  <records-highlights2>
    <lightning-formatted-name slot="primaryField" data-value="Ada Lovelace"></lightning-formatted-name>
    <ul slot="actions">
      <li data-target-selection-name="sfdc:QuickAction.Global.NewCase"><button name="Global.NewCase">New Case</button></li>
      <li data-target-selection-name="sfdc:StandardButton.Lead.Submit"><button name="Submit">Submit for Approval</button></li>
    </ul>
    <records-highlights-details-item slot="secondaryFields" data-label="Company"><span id="hcompany">Analytical Engines</span></records-highlights-details-item>
    <records-highlights-details-item slot="secondaryFields" data-label="Title"><span id="htitle">Analyst</span></records-highlights-details-item>
  </records-highlights2>
  <div class="slds-path"><ul class="slds-path__nav" role="listbox">
    <li class="slds-path__item slds-is-complete"><a role="option" class="slds-path__link" title="New"><span class="slds-path__title">New</span></a></li>
    <li class="slds-path__item slds-is-current slds-is-active"><a role="option" aria-selected="true" class="slds-path__link" title="Working"><span class="slds-path__title">Working</span></a></li>
    <li class="slds-path__item slds-is-incomplete"><a role="option" class="slds-path__link" title="Closed" onclick="window.stage='Closed'"><span class="slds-path__title">Closed</span></a></li>
  </ul></div>
  <ul class="slds-tabs_default__nav" role="tablist">
    <li data-label="Related" title="Related"><a role="tab" aria-selected="true" data-label="Related" onclick="window.tab='Related'">Related</a></li>
    <li data-label="Details" title="Details"><a role="tab" aria-selected="false" data-label="Details" onclick="window.tab='Details'">Details</a></li>
  </ul>
  <lst-related-list-single-container>
    <article class="slds-card" aria-label="Campaign History">
      <div class="slds-card__header"><h2 class="slds-card__header-title">
        <a href="/lightning/r/Lead/00Q000000000001AAA/related/CampaignMembers/view"><span title="Campaign History">Campaign History</span> <span title="(0)">(0)</span></a>
      </h2></div>
    </article>
  </lst-related-list-single-container>
</div></body></html>`;
