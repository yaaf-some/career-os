pass

Re-verified on origin/main @ 4420b73 (2026-12-08, sweep re-run before archive).

$ bash scripts/deploy.test.sh
  ok   first deploy failure: the CI lock is released
  ok   exited container: deploy exits 0
  ok   exited container: its image was tagged as the rollback
  ok   held lock: gives up with a non-zero exit
  ok   held lock: nothing was backed up or built
  ok   held lock: the other holder's lock is still there
  ok   lock: taken before the backup
  ok   lock: held when the backup ran
  ok   SIGTERM: exits 143
  ok   SIGTERM: warns the new containers are unverified
  ok   SIGTERM: shows the retag command
  ok   SIGTERM: shows the up command
  ok   SIGTERM: no automatic rollback (new image still runs)
  ok   SIGTERM: the CI lock is released
  ok   SIGTERM: a deploy.sh drill outside this run survives (decoy alive)
  exit 0

$ bash scripts/restore-drill.sh
  ok   admin owner: txid 000000000000066e, 16814080 bytes, 201 jobs
  2026-12-08T16:21:58Z restore drill ok: 1 databases
  exit 0

$ bash scripts/pii-scan.sh origin/main
  exit 0

Done-when:
- [x] docs/runbooks/RESEARCH.md written with cited primary sources
- [x] docs/runbooks/STANDARD.md defines the template and review checklist
- [x] Initial runbooks (deploy-and-rollback, sqlite-backup-and-restore, ai-bridge-and-tailscale-triage) written and drilled
- [x] scripts/pii-scan.sh passes
- [x] check.md written with pass
