/**
 * Standard Salesforce UI patterns for unit tests (M12a-5), our own minimal stand-ins: a record
 * modal with its close button, the "We hit a snag" error dialog, a toast, two cards with the
 * same button label, a form section and a custom component (`c-task-board`).
 */
export const CONTROLS_PAGE = `<!doctype html><html><body>
<script>
  customElements.define('records-record-edit-error', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<div><strong>Review the following fields</strong><ul><li><a>Company</a></li></ul></div>';
    }
  });
  customElements.define('c-task-board', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<article class="slds-card"><h2 class="slds-card__header-title">Task Board</h2>' +
        '<label for="note">Note</label><input id="note" class="slds-input">' +
        '<button class="slds-button" onclick="window.added=(window.added||0)+1">Add</button></article>';
    }
  });
</script>
<div class="oneContent active">
  <article class="slds-card"><h2 class="slds-card__header-title">Contacts</h2>
    <button class="slds-button" onclick="window.newIn='Contacts'">New</button></article>
  <article class="slds-card"><h2 class="slds-card__header-title">Opportunities</h2>
    <button class="slds-button" onclick="window.newIn='Opportunities'">New</button></article>
  <div class="slds-section"><h3 class="slds-section__title">Address Information</h3>
    <label for="city">City</label><input id="city"></div>
  <c-task-board></c-task-board>
</div>
<section role="dialog" class="slds-modal slds-fade-in-open"><div>
  <button class="slds-modal__close" title="Cancel and close" onclick="window.closedModal=true"><span class="slds-assistive-text">Cancel and close</span></button>
  <h2 class="slds-modal__title">New Lead</h2>
  <footer class="slds-modal__footer"><runtime_platform_actions-actions-ribbon><ul>
    <li data-target-selection-name="sfdc:StandardButton.Lead.SaveEdit"><button name="SaveEdit">Save</button></li>
  </ul></runtime_platform_actions-actions-ribbon></footer>
</div></section>
<div role="dialog" aria-label="We hit a snag.">
  <button title="Close error dialog" onclick="this.parentElement.remove()"><span class="slds-assistive-text">Close error dialog</span></button>
  <h2>We hit a snag.</h2><records-record-edit-error></records-record-edit-error>
</div>
<div class="forceToastMessage slds-notify_toast"><span class="toastMessage">Lead "Ann" was created.</span>
  <button title="Close" onclick="this.parentElement.remove()">x</button></div>
</body></html>`;
