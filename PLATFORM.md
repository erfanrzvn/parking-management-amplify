# Parking platform

The central console provisions a clean customer building from one maintained codebase. Each new building has a separate Amplify application, Cognito user pool, AppSync API and Lambda runtime. Operational records share the platform DynamoDB table, partitioned by a server-assigned tenant ID. The original single-building production deployment is not migrated or changed by this additive rollout.

## Roles and initial accounts

The platform owner is `erfanrezvani@yahoo.com`, in the central pool's `PLATFORM_ADMIN` group. A building's `ADMIN`, `RESIDENT` or `GUARD` account cannot enter the central console. The same email can have independent accounts in different buildings.

Creating a building requires its name, unique address label, administrator email, visitor capacity and a temporary password. Cognito requires that administrator to change the password on first login. The temporary password is held in Secrets Manager only during bootstrap and is not included in tenant list responses. Automated invitation emails are suppressed; give the initial password to the customer privately. Owner bootstrap credentials are saved under ignored `build/platform-owner-credentials.txt` and are never committed. An existing owner account is never reset by the bootstrap script.

No residents, reservations or customer credentials are cloned. The customer starts with one administrator and its configured parking capacity. Existing household code and one-active-guest rules apply independently in each customer instance. Guards retain their dedicated read-only access.

## Storage isolation

`lambda/database.js` maps logical IDs onto `pk=TENANT#<deployment ID>` and `sk=<entity kind>#<JSON ID>`. Tenant identity comes from Lambda environment configuration, never from request input. Logical list operations use partition queries, not whole-table scans. Transactions, household uniqueness records and reservation locks use the same tenant partition. The Lambda IAM policy independently restricts every permitted DynamoDB item operation with `dynamodb:LeadingKeys`; it does not grant Scan. Each API accepts Cognito tokens only from its own pool.

AWS reference: [DynamoDB fine-grained permissions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html).

## Provisioning and recovery

`lambda/platform-control.js` validates owner requests and reserves tenant ID/address atomically. Stable request IDs make a repeated submission idempotent. Step Functions runs `platform-worker.js` through stack creation, administrator bootstrap, Amplify creation and publishing. The registry tracks progress. Failed creation can be resumed with **Retry provisioning**. A failed new tenant stack may be deleted and recreated during retry; the worker never targets the legacy production stack.

Scheduled maintenance reconciles interrupted workflows and renews the public AppSync API key periodically. The public key authorizes only public schema operations; private operations still require the appropriate authenticated role. DynamoDB point-in-time recovery is enabled on registry and shared data tables. Deleting the platform stack retains both tables and the owner pool.

## Release

1. Generate templates: `python platform/generate-tenant-template.py` and `python platform/generate-control-template.py`.
2. Install root and Lambda locked dependencies. Run `npm test` and `npm run typecheck`.
3. Build with `npx vite build --outDir build/frontend`; package with `python scripts/package-release.py`.
4. Upload runtime zip, frontend zip and tenant template to a new immutable S3 release prefix. Deploy `platform/control-stack.json` with those object keys and `CAPABILITY_NAMED_IAM`.
5. Run `node platform/bootstrap.cjs` to publish the owner console. This script uses the explicitly designated owner email.

Updating the platform release changes the template for future customers. Updating existing customer runtimes/sites is a separate explicit release operation; it is not automatically applied by the creation workflow. Customer deletion and billing are not included in this version.

## Verification

`npm test` covers the existing booking/role contract plus tenant partition mapping and central authorization. `test/platform-live.cjs` exercises real owner sign-in, creation, duplicate request handling, customer hosting and cross-tenant access denial. `test/live-api.cjs` accepts `TEST_TENANT_CONFIG`, `SHARED_DATA_TABLE` and `HOUSEHOLD_TABLE` for all 27 live operations within an explicitly selected test tenant. Generated credentials and reports remain under ignored `build/`.
