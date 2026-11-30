# Cluster upgrade at Initech

I moved 12 Kubernetes clusters to a new minor version with Terraform and Argo CD. The upgrade took 6 weeks and no customer-facing downtime happened.

## What went well

Preflight checks caught two removed APIs before the first production cluster. Each cluster was drained one node pool at a time.

## What I would change

Next time I would automate the preflight checks and run them on every pull request.
