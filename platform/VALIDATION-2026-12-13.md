# Platform release verification — 2026-12-13

Console: https://production.d331gytm950xfc.amplifyapp.com/

- Amplify production deployment 3 succeeded. The deployed HTML and platform JavaScript hashes match the final local build exactly.
- 40 automated logic/authorization tests passed.
- 126 responsive page/viewport checks passed across 320–1440 px.
- The AWS-hosted integration runner passed 18 scenarios covering all 27 AppSync operations; fixture cleanup reported no errors.
- Two independent Amplify/Cognito customer deployments were successfully provisioned. Foreign Cognito tokens, cross-tenant record access and customer access to the owner console were rejected.
- IAM simulation allowed reads of the tenant's own partition, denied the other tenant's partition and denied Scan.
- Live browser checks confirmed owner login, building listing, CORS, duplicate-address rejection and customer resident/booking operations.
- Both disposable customer deployments, test data, test owner, QA runner/IAM stack, QA S3 archive versions and the three test Lambda log groups were removed. The central owner and original single-building production app were preserved.
- Owner account is enabled and requires a password change at first sign-in. Credentials remain only in the ignored local build/platform-owner-credentials.txt file.

Initial platform release file SHA-256 (before the subsequent shared CSS revision):

- index.html: 5BF64FC7EEB0B2A986DA85E4C4E7E03EF40C25747B522ED6A80BB133DF09AF69
- PlatformConsole-tV8-2bSj.js: 88CA93108F4E29B38C786F603DFE9CBD452EF4CB85E5B7270F9418BB798ADB3A

The existing single-building production app was not migrated to the shared tenant table. New customers created through the central console use isolated partitions in the shared table.
