# Non-Quote Workflows Feature Reference Specification

This document captures the complete specification and architecture for adding **non-quote workflows** to Workshop (**Product Low Stock Alert**, **Unpaid Dues Over Bill Date**, and **Custom Action Workflows**) along with the **"Run Now" action button** and **"+ Create Action"** builder.

---

## 1. Confirmed Requirements & Design Decisions

1. **Workflow Selection & Actions UX:**
   - Clicking **+ New workflow** opens a template chooser modal (instead of immediately creating a Quotation workflow) so users can choose:
     - **Product Low Stock Alert** (`workflowType: 'low_stock'`)
     - **Unpaid Dues Over Bill Date** (`workflowType: 'overdue_bills'`)
     - **Custom Action Workflow** (`workflowType: 'custom'`)
     - **Quotation Pipeline** (`workflowType: 'quotation'`, existing default)
   - Add a **"Run Now"** action button (both in the Workflows list row actions and inside the Workflow Editor toolbar/inspector) to execute workflows on demand.
   - Add a **"+ Create Action"** button inside the editor's `AddStepModal` so users can define custom action steps (email alerts, in-app notifications, low stock checks, overdue bill reminders, or custom logs) and append them to a workflow branch.

2. **Execution Triggering:**
   - Non-quote workflows run immediately on demand when the user clicks **"Run Now"** (`POST /api/workflows/:id/run-now`).

3. **Recipients & Alert Targets:**
   - **Product Low Stock Alert:** Sends an alert email to the **Workspace Owner** (`shop_profiles.email`) plus any configured step `recipients`, and inserts an in-app notification into `notifications`.
   - **Unpaid Dues Over Bill Date:** Sends an individualized payment reminder email to each **Customer** (`people.email`) for overdue unpaid bills, plus sends an aggregate **Owner Summary** email to `shop_profiles.email` / configured `recipients` and creates an in-app notification.

---

## 2. Database & Isolation Design (Zero Breaking Schema Changes)

All existing schema tables in `backend/init-db.js` already support this design:
- `workflows.nodes` (`JSONB`): Store `workflowType` (`'quotation' | 'low_stock' | 'overdue_bills' | 'custom'`) and `config` inside `nodes`:
  - `low_stock`: `{ workflowType: 'low_stock', config: { stockThreshold: 5 }, trigger, switch, acceptedSteps, declinedSteps }`
  - `overdue_bills`: `{ workflowType: 'overdue_bills', config: { graceDays: 0, includeNoDueDate: false }, trigger, switch, acceptedSteps, declinedSteps }`
  - `custom`: `{ workflowType: 'custom', config: {}, trigger, switch, acceptedSteps, declinedSteps }`
- **Quotation Isolation (`backend/src/routes/quotes.js`):**
  - Filter `enqueueQuoteWorkflow` and `isEmailStepActiveInWorkflow` with:
    ```sql
    AND COALESCE(nodes->>'workflowType', 'quotation') = 'quotation'
    ```
    so creating or running non-quote workflows never interferes with the active Live Quotation workflow.
- **Single-Live Rule (`backend/src/routes/workflows.js`):**
  - Scope single-live enforcement per `(user_id, COALESCE(nodes->>'workflowType', 'quotation'))` instead of deactivating workflows of a different type.
  - Ensure `ensureWorkflowMaintenance` and `GET /api/workflows` do **not** overwrite non-quote workflows whose `acceptedSteps` is empty with `DEFAULT_WORKFLOW_TEMPLATE`.

---

## 3. Backend Execution Engine (`backend/src/routes/workflows.js`)

### Endpoint
- `POST /api/workflows/:id/run-now` (protected by `requireAuth`, scoped by `req.workspaceId`)

### Queries (Parameterized & Workspace-Scoped)
- **Low Stock Products (`stockThreshold` default `5`):**
  ```sql
  SELECT id, name, sku, category, stock, unit, price
  FROM products
  WHERE user_id::text = $1::text
    AND LOWER(COALESCE(status, 'active')) = 'active'
    AND COALESCE(stock, 0) <= $2
  ORDER BY stock ASC, id ASC
  LIMIT 200
  ```
- **Overdue Unpaid Bills (`graceDays` default `0`, `Asia/Kolkata` calendar):**
  ```sql
  SELECT b.*, p.name AS customer_name, p.email AS customer_email, p.phone AS customer_phone
  FROM bills b
  LEFT JOIN people p ON b.customer_id = p.id
  WHERE b.user_id::text = $1::text
    AND LOWER(COALESCE(b.status, 'unpaid')) = 'unpaid'
    AND (
      (b.due_date IS NOT NULL AND b.due_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int * INTERVAL '1 day'))
      OR ($3::boolean = true AND b.due_date IS NULL AND (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ((15 + $2::int) * INTERVAL '1 day'))
    )
  ORDER BY COALESCE(b.due_date, b.created_at::date) ASC, b.id ASC
  ```
- **In-App Notification (`notifications`):**
  - Insert into `notifications (user_id, title, body, type, read, created_at)` when `req.workspaceId` matches UUID format, and publish realtime event via `insforge.realtime.publish(\`notifications:\${workspaceId}\`, ...)`.
- **Logs & History (`workflow_runs` + Redis `run:${runId}:logs`):**
  - Create a `workflow_runs` row, push per-step logs to Redis, update `current_step` and `status` (`Completed`), and invalidate workflow run caches.
  - Ensure `synthesizeWorkflowLogs` checks `workflowType` so non-quote runs never synthesize quotation fallback logs.

---

## 4. Email Templates Reference (Escaped HTML via `escapeHtml`)

When implementing later, create `backend/src/templates/emails/workflowAlertTemplates.js` with 4 HTML template builders (using `escapeHtml` on every dynamic field and `sendEmail` from `backend/src/lib/smtp.js`):

1. `getLowStockAlertEmailTemplate({ shopName, threshold, products })` — Table showing Product Name, SKU, Category, Current Stock + Unit, and Out-of-Stock / Low-Stock badge.
2. `getOverdueCustomerReminderTemplate({ shopName, customerName, billNumber, orderNumber, amount, dueDate, daysOverdue, supportEmail, supportPhone })` — Customer-facing overdue invoice payment reminder card.
3. `getOverdueOwnerSummaryTemplate({ shopName, bills, totalOverdueAmount, graceDays })` — Owner/team summary table of all overdue unpaid bills, missing-email indicators, and total overdue ₹ amount.
4. `getCustomWorkflowActionEmailTemplate({ shopName, workflowName, actionTitle, message })` — Email card for custom user-created email action steps.

*(All sent emails should also be logged in the `emails` table with `direction = 'sent'` and `user_id = workspaceId`.)*

---

## 5. Frontend Changes Reference (`src/pages/Workflows/index.jsx`)

1. **`CreateWorkflowModal`:** Triggered by **+ New workflow**; lets the user pick workflow type (`low_stock`, `overdue_bills`, `custom`, `quotation`), enter workflow name, and set initial threshold/grace days.
2. **Workflows List Table:**
   - Display workflow type badge beside the name (`Low Stock`, `Overdue Dues`, `Custom`, `Quotes`).
   - Add a **Run Now** button in the `ACTIONS` column.
3. **Editor (`WorkflowEditor` + `WorkflowVisualGraph`):**
   - Render dynamic Trigger, Switch, and Branch labels based on `workflowType` instead of hardcoding `"When Quote updated"` / `"Accepted"` / `"Declined"`.
   - Add a **Run Now** button in the Editor tab bar that calls `POST /api/workflows/:id/run-now`, refreshes runs, and opens the `Runs` tab with the execution logs selected.
   - Add threshold/grace-days/custom-message configuration fields inside the **Node Details** sidebar.
4. **`AddStepModal` & "+ Create Action" Button:**
   - Include new built-in actions (`Scan Low Stock Products`, `Send Low Stock Alert Email`, `Find Overdue Unpaid Bills`, `Send Customer Payment Reminder`, `Send Owner Overdue Summary`, `Create In-App Alert Notification`).
   - Include a **+ Create Action** toggle/form inside `AddStepModal` so users can define custom action steps (`title`, `actionKind`, `desc`, `targetEmail`, `customMessage`) and save them into the workflow.
