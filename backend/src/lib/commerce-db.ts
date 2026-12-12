/**
 * CMRC-4 (docs/slices/cmrc-4.md; PROTOTYPE). Owns the five commerce-private key families.
 * Callers normalize email and spread the returned table and key together into their commands.
 * The migration tool uses only the key grammar; it selects both tables explicitly.
 * The upload handler also loads this module via resources/presign but needs no private access.
 */
function commerceTableName(): string {
    const name = process.env.COMMERCE_TABLE_NAME;
    if (!name?.trim()) {
        // Some handlers log only an error class. Identify the configuration fault without logging any key.
        console.error("COMMERCE_TABLE_NAME is required for commerce data");
        throw new Error("Missing COMMERCE_TABLE_NAME");
    }
    return name;
}

const ORDER = "ORDER#";
const CUSTOMER_ORDER = "CUSTORDER#";
const CUSTOMER = "CUSTOMER#";
const ORDER_COUNTER = "COUNTER#ORDER";
const COUPON_USE = "COUPONUSE#";
export { CUSTOMER as CUSTOMER_PREFIX, CUSTOMER_ORDER as CUSTOMER_ORDER_PREFIX };

/**
 * Every key prefix this module owns. The key-ownership test refuses each of them outside this file; the copy tool of
 * `cmrc-2` imports the same list. A new commerce-private kind is added here, with its reference function.
 */
export const COMMERCE_PRIVATE_PREFIXES = [ORDER, CUSTOMER_ORDER, CUSTOMER, ORDER_COUNTER, COUPON_USE] as const;

/** The table and the full key of one item: the input of a GetItem, the start of an UpdateItem. */
type ItemRef = { TableName: string; Key: { PK: string; SK: string } };

/** The table and the key condition of every item of one tenant whose sort key starts with a prefix. */
type PrefixQuery = {
    TableName: string;
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)";
    ExpressionAttributeValues: { ":pk": string; ":sk": string };
};

const itemRef = (tenantId: string, sk: string): ItemRef => ({ TableName: commerceTableName(), Key: { PK: `TENANT#${tenantId}`, SK: sk } });

const prefixQuery = (tenantId: string, skPrefix: string): PrefixQuery => ({
    TableName: commerceTableName(),
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
    ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}`, ":sk": skPrefix },
});

/** One order: `ORDER#<orderId>`. */
export const orderRef = (tenantId: string, orderId: string): ItemRef => itemRef(tenantId, `${ORDER}${orderId}`);

/** One customer profile: `CUSTOMER#<normalizedEmail>`. */
export const customerRef = (tenantId: string, normalizedEmail: string): ItemRef => itemRef(tenantId, `${CUSTOMER}${normalizedEmail}`);

/** One row of the email → order index: `CUSTORDER#<normalizedEmail>#<orderId>`. */
export const customerOrderRef = (tenantId: string, normalizedEmail: string, orderId: string): ItemRef =>
    itemRef(tenantId, `${CUSTOMER_ORDER}${normalizedEmail}#${orderId}`);

/** The tenant's order-number counter: `COUNTER#ORDER`. */
export const orderCounterRef = (tenantId: string): ItemRef => itemRef(tenantId, ORDER_COUNTER);

/** The same SHA-256 hex of the normalized address as the mail rate key. */
export const couponUseRef = (tenantId: string, couponId: string, emailHash: string): ItemRef =>
    itemRef(tenantId, `${COUPON_USE}${couponId}#${emailHash}`);

/** Every order of the tenant. */
export const ordersQuery = (tenantId: string): PrefixQuery => prefixQuery(tenantId, ORDER);

/** Every customer profile of the tenant. */
export const customersQuery = (tenantId: string): PrefixQuery => prefixQuery(tenantId, CUSTOMER);

/** Every index row of one customer: `CUSTORDER#<normalizedEmail>#…`. */
export const customerOrdersQuery = (tenantId: string, normalizedEmail: string): PrefixQuery =>
    prefixQuery(tenantId, `${CUSTOMER_ORDER}${normalizedEmail}#`);

/**
 * The order id of one row of the email → order index: the text after the last `#` of its sort key
 * (`CUSTORDER#<normalizedEmail>#<orderId>` → `<orderId>`). The inverse of `customerOrderRef` for the order id. A sort
 * key without `#` is returned whole. (CMRC-1B: the rule the renderer's `getCustomerOrders` applied before the read
 * moved to `customers/self-service.ts`.)
 */
export const orderIdOfCustomerOrder = (sk: string): string => sk.slice(sk.lastIndexOf("#") + 1);
