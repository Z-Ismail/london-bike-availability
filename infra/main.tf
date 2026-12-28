terraform {
  required_version = ">= 1.9"
  required_providers {
    snowflake = {
      source  = "snowflakedb/snowflake"
      version = "~> 2.0"
    }
  }
}

# Account, user and key come from SNOWFLAKE_* environment variables, so none of them are stored here.
provider "snowflake" {
  role = "ACCOUNTADMIN"
}

variable "credit_limit" {
  description = "Most credits this project may use in a month. The warehouse stops when it gets there."
  type        = number
  default     = 5
}

variable "builder_user" {
  description = "The Snowflake user that runs the build."
  type        = string
  sensitive   = true
}

resource "snowflake_resource_monitor" "bikes" {
  name                      = "BIKES_LIMIT"
  credit_quota              = var.credit_limit
  frequency                 = "MONTHLY"
  start_timestamp           = "IMMEDIATELY"
  notify_triggers           = [75]
  suspend_trigger           = 90
  suspend_immediate_trigger = 100
}

resource "snowflake_warehouse" "bikes" {
  name                = "BIKES_WH"
  warehouse_size      = "XSMALL"
  auto_suspend        = 60
  auto_resume         = true
  initially_suspended = true
  resource_monitor    = snowflake_resource_monitor.bikes.fully_qualified_name
}

resource "snowflake_database" "bikes" {
  name                        = "BIKES"
  data_retention_time_in_days = 1
}

resource "snowflake_schema" "bikes" {
  for_each = toset(["RAW", "MAIN"])
  database = snowflake_database.bikes.name
  name     = each.key
}

resource "snowflake_account_role" "builder" {
  name = "BIKES_BUILDER"
}

resource "snowflake_grant_account_role" "builder" {
  role_name = snowflake_account_role.builder.name
  user_name = var.builder_user
}

resource "snowflake_grant_privileges_to_account_role" "warehouse" {
  account_role_name = snowflake_account_role.builder.name
  privileges        = ["USAGE", "OPERATE"]
  on_account_object {
    object_type = "WAREHOUSE"
    object_name = snowflake_warehouse.bikes.name
  }
}

resource "snowflake_grant_privileges_to_account_role" "database" {
  account_role_name = snowflake_account_role.builder.name
  privileges        = ["USAGE"]
  on_account_object {
    object_type = "DATABASE"
    object_name = snowflake_database.bikes.name
  }
}

resource "snowflake_grant_privileges_to_account_role" "schema" {
  for_each          = snowflake_schema.bikes
  account_role_name = snowflake_account_role.builder.name
  privileges        = ["USAGE", "CREATE TABLE", "CREATE VIEW", "CREATE STAGE"]
  on_schema {
    schema_name = each.value.fully_qualified_name
  }
}
