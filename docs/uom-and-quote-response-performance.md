# UOM constants and quote response performance

## Why `backend/src/lib/uomConstants.js` remains

The file is still used by the legacy stock compatibility path:

- `packageQuantity.js` imports `DIRECT_MEASURE_UNIT_LIST`.
- `importStock.js` uses that list when recalculating import-stock payment totals.
- `isContainerUomName()` uses it for older product and stock records that do not contain the UOM row's `is_bulk` flag.

Removing the file without migrating those records and callers changes the meaning of units such as `kgs`, `pcs`, and `mtr`. Existing stock/report tests then treat direct units as containers and calculate incorrect stock and loose quantities. Therefore the constants file should remain until every caller receives the configured UOM record, including `is_bulk`, from the database.

## `/api/quotes/respond` slow response

This endpoint is intentionally public because it is opened from a customer quote link. An accepted response performs several required operations: loading and updating the quote, recording the response email, creating the bill, inserting bill items, deducting stock, clearing caches, and queueing workflow processing.

The response-email insert and bill/workflow processing are independent after the quote status update. They now start in parallel, while the endpoint still waits for the email-record operation before returning. This removes one avoidable serial database wait without changing the response behavior or data integrity.

The request log's `Auth: No` is expected for this endpoint and is not an authentication failure.

