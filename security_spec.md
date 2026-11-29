# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Zero Data Deletion Guarantee**: No client (not even an admin) may perform a hard `delete` on `courses`, `users`, `users/{userId}/private`, or `enrollments`. Courses are archived via `isArchived: true`, and enrollments transition via `status`.
2. **Admin Identity Enforcement**: Only an authenticated user whose JWT contains `email == "mdshurovmia68@gmail.com"` AND `email_verified == true` has admin privileges.
3. **Referential Integrity on Enrollments**: An enrollment cannot be created unless `courseId` references an existing, non-archived document in `/courses/{courseId}` and `userId == request.auth.uid`.
4. **Terminal State Locking**: Once an enrollment reaches `'active'` or `'cancelled'`, non-admins cannot alter its status or fields. Students can only create enrollments with `status == 'pending'`.
5. **PII Isolation**: User email and phone reside in `/users/{userId}/private/info` and are strictly accessible only to `userId == request.auth.uid` or `isAdmin()`.
6. **Temporal & Field Immutability**: `createdAt`, `userId`, `courseId`, and `createdBy` cannot be altered after document creation, and timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Email Spoof**: `{ email: "mdshurovmia68@gmail.com", email_verified: false }` creating a course -> `PERMISSION_DENIED`.
2. **Hard Delete Attempt**: Authenticated user or admin calling `deleteDoc` on `/courses/{id}` or `/enrollments/{id}` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Course**: Admin creating course with extra ghost key `{ ..., isFeaturedHack: true }` -> `PERMISSION_DENIED`.
4. **Self-Approval Shortcut**: Student creating enrollment with `{ ..., status: "active" }` instead of `"pending"` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Enrollment**: Student A creating enrollment with `userId: "studentB"` -> `PERMISSION_DENIED`.
6. **Orphan Enrollment**: Student creating enrollment with non-existent `courseId: "fake_course_999"` -> `PERMISSION_DENIED`.
7. **Post-Approval Tampering**: Student updating an `'active'` enrollment to change `amountPaid` or `status` -> `PERMISSION_DENIED`.
8. **Privilege Escalation on User Profile**: Student adding `{ role: "admin" }` to `/users/{uid}` -> `PERMISSION_DENIED`.
9. **Cross-User PII Read**: Student A reading `/users/studentB/private/info` -> `PERMISSION_DENIED`.
10. **Blanket List Query Scraping**: Student calling `getDocs(collection(db, "enrollments"))` without `where("userId", "==", uid)` -> `PERMISSION_DENIED`.
11. **1MB String / Resource Poisoning**: Creating a course with `title` length > 120 or `courseId` > 128 chars or invalid chars `../hack` -> `PERMISSION_DENIED`.
12. **Client Timestamp Spoofing**: Creating or updating a document with `createdAt: new Date("2020-01-01")` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
