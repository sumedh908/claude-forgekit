---
paths:
  - '**/*.tf'
  - '**/*.tfvars'
---

# Terraform Coding Conventions

> ForgeKit coding standards for Terraform. Applies to `.tf` and `.tfvars` files.

## Naming Conventions

- Resources, variables, outputs, locals, and modules: `snake_case`
- Resource names describe what the resource is, not its type: `web_server` (not `ec2_web_server`)
- Data sources: prefix with the data they represent: `current_account`, `existing_vpc`
- Modules: noun describing the infrastructure unit (`networking`, `rds_cluster`, `ecs_service`)
- Boolean variables: prefix with `enable_` or `create_` (`enable_deletion_protection`, `create_dns_record`)

## File Organization

Split every root module and reusable module into these dedicated files:

| File           | Contents                                                       |
| -------------- | -------------------------------------------------------------- |
| `main.tf`      | Core resource declarations                                     |
| `variables.tf` | All `variable` blocks with `description`, `type`, and defaults |
| `outputs.tf`   | All `output` blocks with `description`                         |
| `versions.tf`  | `terraform` block and `required_providers` with version pins   |
| `locals.tf`    | `locals` block for computed values and shared tags             |
| `data.tf`      | All `data` source blocks                                       |

Never combine all resources in one monolithic `.tf` file.

## Providers and Versions

- Pin provider versions with `~>` (patch-flexible) or `=` (exact) constraints in `required_providers`
- Pin the Terraform CLI minimum version in the `required_version` field
- Never leave provider versions unconstrained (no `version = ">= 0.0.0"`)

## Variables and Outputs

- Every `variable` block must have `description` and `type`; `default` only when a safe default exists
- Mark secrets and credentials with `sensitive = true`
- Every `output` block must have `description`
- Never expose sensitive values in outputs unless the consuming module explicitly needs them

## Tagging

- All taggable resources must include at minimum: `Name`, `Environment`, `Project`
- Define shared tags in a `locals` block and reference them via `merge()`:
  ```hcl
  locals {
    common_tags = {
      Project     = var.project_name
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
  # Usage: tags = merge(local.common_tags, { Name = "web-server" })
  ```

## Security and Secrets

- No hardcoded credentials, API keys, account IDs, or ARNs
- Use `data "aws_caller_identity"` and similar data sources for dynamic account/region values
- Reference secrets from a secrets manager (AWS Secrets Manager, Vault) via data sources — not `var` defaults
- `sensitive = true` on any variable or output containing a secret

## Modules

- Extract a module when the same pattern appears in 2+ places
- Pin module sources to a specific tag or commit — never to a branch (`?ref=v1.2.0` not `?ref=main`)
- Module inputs and outputs follow the same naming and documentation rules as root module variables

## State

- Remote state only in non-local environments (S3 + DynamoDB, GCS, Terraform Cloud)
- State locking required — never disable locking
- One state file per environment per service boundary; never mix environments in one state
- `terraform_remote_state` data source for cross-module references; avoid tight coupling

## Lifecycle and Drift

- `lifecycle { prevent_destroy = true }` on stateful resources (databases, state buckets); comment why
- `ignore_changes` only for attributes managed outside Terraform (auto-scaling group tags, externally rotated certs); list the specific attributes, not `all`
- Use `data` sources for existing infrastructure; never `terraform import` without also adding the resource block

## Patterns to Use

- `for_each` over `count` when creating multiple resources from a map or set (preserves identity on changes)
- `dynamic` blocks for repeated nested blocks within a resource
- `templatefile()` for multi-line user data / config templates; keep templates in a `templates/` subdirectory
- `locals` for expressions used in 2+ places to avoid repetition

## Patterns to Avoid

- `count = 0` / `count = 1` for feature flags — use `for_each = var.enable_x ? toset(["x"]) : toset([])`
- `terraform taint` (deprecated) — use `terraform apply -replace`
- Hardcoded availability zones or region-specific strings — use `data "aws_availability_zones"`
- `null_resource` as a workaround for lifecycle gaps — find the proper resource or provider
