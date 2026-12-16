INSERT INTO "User" (id,name,email,"passwordHash","updatedAt") VALUES ('legacy-owner','Owner','owner@fixture.example','fixture-hash','2026-12-12 12:30:00');
INSERT INTO "WorkSpace" (id,"ownerId",name,personal) VALUES ('legacy-space','legacy-owner','Personal',true);
INSERT INTO "WorkSeat" (id,"spaceId",label,"expiresAt") VALUES ('seat-1','legacy-space','A','2027-01-01'),('seat-2','legacy-space','B','2027-01-01');
INSERT INTO "NativeSource" ("spaceId",provider,"externalId","encryptedKey") VALUES ('legacy-space','chatgpt','org-example','opaque-ciphertext');
INSERT INTO "NativeGrant" ("codeHash","spaceId","ownerId",callback,challenge,"expiresAt") VALUES ('code-1','legacy-space','legacy-owner','fixture','x','2027-01-01'),('code-2','legacy-space','legacy-owner','fixture','x','2027-01-01');
INSERT INTO "RuntimeAttempt" ("spaceId","actorId",source,"eventId",time,person,team,model,status,input,output)
VALUES ('legacy-space','legacy-owner','Codex runtime','legacy-event','2026-12-12 12:30:00','Owner','Personal','fixture','completed',17,4);
INSERT INTO "Tenant" (id,name,email,"planId","updatedAt")
VALUES ('legacy-owner','Owner','owner@fixture.example','Free','2026-12-12 12:30:00');
INSERT INTO "UsageEvent" (id,"tenantId",type,"inputTokens","outputTokens","totalTokens","costMicroCents")
VALUES ('legacy-usage','legacy-owner','ai_tokens',17,4,21,317);
INSERT INTO "IdempotencyRecord" (id,key,"tenantId",endpoint,"requestHash","statusCode","responseBody")
VALUES ('legacy-receipt','retry-1','legacy-owner','/generate','request-fixture',200,'{"totalTokens":21}');
