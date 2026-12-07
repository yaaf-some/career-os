pass

Branch: feat/fit-shadow-run (from main dd8be3f)

## 1. cargo fmt --all --check
exit 0

## 2. cargo clippy --all-targets --all-features -- -D warnings
exit 0 (Checking career-os-api; Finished dev profile)

## 3. cargo test --locked -p career-os-api fit
exit 0
test fit::config::tests::the_defaults_stand_in_for_missing_blocks ... ok
test fit::config::tests::the_skill_lists_flatten_groups_and_keep_aliases_for_matching ... ok
test fit::config::tests::the_taxonomy_replaces_the_target_roles_and_the_roles_stand_in_without_it ... ok
test fit::config::tests::the_canonical_json_holds_no_floats_and_sorted_keys ... ok
test fit::config::tests::the_same_settings_in_any_order_give_the_same_hash ... ok
test fit::config::tests::a_setting_the_engine_reads_changes_the_hash_and_the_shortlist_does_not ... ok
test fit::fixtures::tests::the_base_files_read_and_the_empty_config_has_no_settings ... ok
test fit::fixtures::tests::the_cases_cover_every_signed_off_row_and_each_edge ... ok
test fit::gates::tests::a_core_title_with_a_signal_match_is_flagged_not_dropped ... ok
test fit::gates::tests::a_drop_outranks_a_stretch_and_the_primary_is_the_drop ... ok
test fit::gates::tests::a_job_with_nothing_stated_passes_under_the_defaults ... ok
test fit::gates::tests::a_title_only_rule_drops_and_an_unless_word_keeps_the_job ... ok
test fit::gates::tests::citizenship_obtainable_clearance_and_work_authorization_only_flag ... ok
test fit::gates::tests::dealbreakers_keep_file_order_for_the_primary_rule ... ok
test fit::gates::tests::every_signal_name_is_a_setting_name ... ok
test fit::gates::tests::no_stated_place_passes_with_a_flag_and_no_area_drops_nothing ... ok
test fit::gates::tests::pay_and_seniority_never_gate ... ok
test fit::gates::tests::rule_1_drops_a_refusal_only_for_a_candidate_who_needs_sponsorship ... ok
test fit::gates::tests::rule_2_drops_an_active_clearance_unless_the_setting_flags_it ... ok
test fit::gates::tests::rule_3_drops_remote_only_when_remote_anywhere_is_off ... ok
test fit::gates::tests::rule_4_drops_onsite_or_hybrid_work_with_no_stated_place_in_the_area ... ok
test fit::gates::tests::rule_5_matches_the_title_and_a_quoted_signal ... ok
test fit::gates::tests::rule_6_stretches_an_excluded_or_too_high_level_and_caps_the_score ... ok
test fit::gates::tests::rule_7_stretches_stated_years_above_the_candidate_plus_tolerance ... ok
test fit::gates::tests::several_stated_places_pass_when_any_one_is_in_the_area ... ok
test fit::gates::tests::the_hits_follow_the_table_order ... ok
test fit::gates::tests::the_model_years_count_only_when_the_posting_states_none_and_its_quote_states_them ... ok
test fit::gates::tests::unknown_mode_flags_by_default_and_drops_when_the_setting_says_so ... ok
test fit::rubric::tests::a_listed_skill_in_two_lists_takes_the_stronger_credit ... ok
test fit::rubric::tests::a_skill_alias_and_the_scan_find_the_same_skill_once ... ok
test fit::rubric::tests::comp_follows_the_floor_and_the_target_with_no_rounding_error ... ok
test fit::rubric::tests::end_user_support_counts_only_without_automation ... ok
test fit::rubric::tests::every_part_says_why_and_the_parts_are_in_order ... ok
test fit::rubric::tests::growth_adds_its_parts_and_caps_the_learning_and_phrase_bonuses ... ok
test fit::rubric::tests::hourly_and_monthly_pay_become_yearly_and_range_middles_count ... ok
test fit::rubric::tests::scope_takes_the_family_and_the_signals_and_clamps_at_zero_and_100 ... ok
test fit::rubric::tests::stack_gives_one_strong_must_have_two_thirds_and_no_skills_half ... ok
test fit::rubric::tests::the_result_does_not_depend_on_the_order_of_the_facts ... ok
test fit::rubric::tests::the_scan_adds_listed_skills_at_half_weight_and_unknown_skills_come_from_the_model_only ... ok
test fit::rubric::tests::the_score_is_the_sum_of_the_parts_and_the_cap_only_lowers_it ... ok
test fit::rubric::tests::the_taxonomy_replaces_the_target_roles_and_roles_stand_in_when_it_is_empty ... ok
test fit::rubric::tests::unstated_pay_another_currency_and_no_floor_take_the_unstated_credit_and_a_flag ... ok
test fit::determinism::results_match_the_pinned_snapshot ... ok
test fit::fixtures::tests::every_case_gives_its_expected_result ... ok
test fit::determinism::the_snapshot_check_refuses_a_change_without_a_bump ... ok
test fit::determinism::random_settings_and_postings_keep_the_score_in_range_and_order_free ... ok
test fit::determinism::dealbreaker_order_moves_only_the_primary_rule_and_to_the_first_listed_match ... ok
test fit::determinism::every_case_and_shuffle_keeps_the_score_in_range_and_the_sum_of_the_parts ... ok
test fit::run::tests::a_second_run_assesses_nothing_new ... ok
test fit::settings::tests::a_wrongly_typed_setting_is_named_and_its_value_is_not_repeated ... ok
test fit::settings::tests::an_absent_or_empty_block_is_none_or_the_defaults ... ok
test fit::settings::tests::defaults_are_the_spec_values ... ok
test fit::settings::tests::families_read_with_their_tier_and_titles ... ok
test fit::run::tests::a_job_deleted_mid_run_writes_nothing ... ok
test fit::run::tests::a_job_without_a_description_is_stored_as_unscored ... ok
test fit::run::tests::an_edit_mid_run_drops_the_stale_result ... ok
test fit::determinism::every_case_is_byte_identical_over_100_shuffles ... ok
test fit::store::tests::the_hash_is_stable_and_follows_every_job_field ... ok
test fit::tests::a_drop_outranks_a_stretch_and_gets_no_score ... ok
test fit::tests::a_job_without_a_description_is_unscored_and_keeps_its_stretch_rule ... ok
test fit::tests::a_stretch_is_capped_and_its_score_is_the_sum_of_the_parts_under_the_cap ... ok
test fit::tests::the_time_is_the_parameter_and_the_version_is_stamped ... ok
test fit::run::tests::current_verified_facts_are_linked_to_the_result ... ok
test fit::run::tests::shadow_run_writes_the_result_and_leaves_the_status_alone ... ok
test fit::run::tests::the_batch_size_limits_each_run ... ok
test fit::store::tests::the_db_hash_moves_only_with_job_fields ... ok
test fit::store::tests::facts_are_appended_and_the_newest_ok_row_is_current ... ok
test fit::store::tests::an_older_schema_row_is_kept_but_not_current ... ok
test fit::store::tests::failures_are_counted_per_input_hash ... ok
test result: ok. 76 passed; 0 failed; 0 ignored; 0 measured; 449 filtered out; finished in 1.99s

Summary: 76 passed, 0 failed in the fit filter; fit::run has 7 tests (all ok).
