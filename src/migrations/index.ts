import * as migration_20261002_214737_initial from './20261002_214737_initial';
import * as migration_20261014_051732_courses_versions_lesson_plans from './20261014_051732_courses_versions_lesson_plans';
import * as migration_20261014_052113_task_tree_and_theory_items from './20261014_052113_task_tree_and_theory_items';
import * as migration_20261014_052312_scenarios from './20261014_052312_scenarios';
import * as migration_20261014_052625_frameworks_competencies_references from './20261014_052625_frameworks_competencies_references';
import * as migration_20261014_053500_grading_scales_and_publishing from './20261014_053500_grading_scales_and_publishing';
import * as migration_20261014_053903_courseware_permissions from './20261014_053903_courseware_permissions';
import * as migration_20261015_025540_partners from './20261015_025540_partners';
import * as migration_20261015_031917_partner_images from './20261015_031917_partner_images';
import * as migration_20261015_040842_partner_links from './20261015_040842_partner_links';
import * as migration_20261016_173341_teacher_resources from './20261016_173341_teacher_resources';
import * as migration_20261016_180115_teacher_resource_descriptions_and_icons from './20261016_180115_teacher_resource_descriptions_and_icons';
import * as migration_20261017_194306_cms_admin_role from './20261017_194306_cms_admin_role';
import * as migration_20261026_014802_sources_replace_references from './20261026_014802_sources_replace_references';
import * as migration_20261026_021707_scenario_positions_and_difficulty from './20261026_021707_scenario_positions_and_difficulty';
import * as migration_20261026_024810_course_enrolment_facts from './20261026_024810_course_enrolment_facts';
import * as migration_20261026_030346_credentials from './20261026_030346_credentials';
import * as migration_20261026_032117_course_prerequisites_and_credential_issued from './20261026_032117_course_prerequisites_and_credential_issued';
import * as migration_20261026_034520_edition_numbers from './20261026_034520_edition_numbers';
import * as migration_20261028_143500_citation_place_and_title from './20261028_143500_citation_place_and_title';
import * as migration_20261028_194448_edition_published_date from './20261028_194448_edition_published_date';
import * as migration_20261028_200131_tighter_course_and_credential_rules from './20261028_200131_tighter_course_and_credential_rules';
import * as migration_20261028_204506_drop_exam_optional from './20261028_204506_drop_exam_optional';
import * as migration_20261029_001816_positions_from_vnas from './20261029_001816_positions_from_vnas';
import * as migration_20261029_033815_scenarios_pick_positions from './20261029_033815_scenarios_pick_positions';
import * as migration_20261029_040720_temporary_short_names from './20261029_040720_temporary_short_names';
import * as migration_20261029_042847_positions_required_credentials from './20261029_042847_positions_required_credentials';
import * as migration_20261102_164652_position_parent_facilities from './20261102_164652_position_parent_facilities';
import * as migration_20261108_042342_task_knowledge_and_skill_statements from './20261108_042342_task_knowledge_and_skill_statements';
import * as migration_20261108_050841_lesson_plans_hold_every_task from './20261108_050841_lesson_plans_hold_every_task';
import * as migration_20261108_054800_scenario_description_and_atctrainer from './20261108_054800_scenario_description_and_atctrainer';
import * as migration_20261108_061041_lesson_plan_resources from './20261108_061041_lesson_plan_resources';
import * as migration_20261108_183706_drop_lesson_plan_grade_boxes from './20261108_183706_drop_lesson_plan_grade_boxes';
import * as migration_20261122_184941_scenario_events from './20261122_184941_scenario_events';
import * as migration_20261122_201012_citation_link from './20261122_201012_citation_link';
import * as migration_20261122_203431_resource_note from './20261122_203431_resource_note';
import * as migration_20261128_213009_lesson_outline from './20261128_213009_lesson_outline';
import * as migration_20261203_015520_scale_point_numbers from './20261203_015520_scale_point_numbers';
import * as migration_20261203_025031_lesson_plan_locations from './20261203_025031_lesson_plan_locations';
import * as migration_20261221_230416_airports from './20261221_230416_airports';
import * as migration_20261221_234714_aircraft_classes from './20261221_234714_aircraft_classes';
import * as migration_20261222_002544_routes from './20261222_002544_routes';
import * as migration_20261222_015200_adaptation_data from './20261222_015200_adaptation_data';
import * as migration_20261225_203409_nav_criteria from './20261225_203409_nav_criteria';
import * as migration_20261225_215127_adrs from './20261225_215127_adrs';
import * as migration_20261225_234328_cdrs from './20261225_234328_cdrs';
import * as migration_20261225_235642_adaptation_data_cdrs from './20261225_235642_adaptation_data_cdrs';
import * as migration_20261226_005625_navigation_data from './20261226_005625_navigation_data';
import * as migration_20261226_154819_nasr_navigation from './20261226_154819_nasr_navigation';
import * as migration_20261226_185218_nasr_parts from './20261226_185218_nasr_parts';
import * as migration_20261227_013500_adars from './20261227_013500_adars';
import * as migration_20261227_060146_arrival_routes from './20261227_060146_arrival_routes';
import * as migration_20261230_005738_optional_courses from './20261230_005738_optional_courses';
import * as migration_20261230_005838_simulators from './20261230_005838_simulators';
import * as migration_20261230_010238_atctrainer_scenarios from './20261230_010238_atctrainer_scenarios';
import * as migration_20261230_012529_atctrainer_scenarios_job from './20261230_012529_atctrainer_scenarios_job';
import * as migration_20261230_020219_airport_pilot_information from './20261230_020219_airport_pilot_information';
import * as migration_20261230_025019_nasr_pilot_airports_switch from './20261230_025019_nasr_pilot_airports_switch';
import * as migration_20261230_034427_scenarios_pick_atctrainer from './20261230_034427_scenarios_pick_atctrainer';
import * as migration_20261230_041557_scenario_event_aircraft from './20261230_041557_scenario_event_aircraft';
import * as migration_20261230_043858_scenario_event_flight_plan from './20261230_043858_scenario_event_flight_plan';
import * as migration_20261230_060539_airport_pages from './20261230_060539_airport_pages';
import * as migration_20261230_104037_books from './20261230_104037_books';
import * as migration_20261230_110848_book_pages from './20261230_110848_book_pages';
import * as migration_20261230_140222_book_revisions from './20261230_140222_book_revisions';
import * as migration_20270101_065447_class_and_criteria_facilities from './20270101_065447_class_and_criteria_facilities';
import * as migration_20270101_080012_adar_named_records from './20270101_080012_adar_named_records';
import * as migration_20270101_084159_adr_named_records from './20270101_084159_adr_named_records';
import * as migration_20270101_091913_adar_other_fields from './20270101_091913_adar_other_fields';
import * as migration_20270101_120121_user_centers from './20270101_120121_user_centers';
import * as migration_20270101_120520_route_centers from './20270101_120520_route_centers';
import * as migration_20270101_143237_center_releases from './20270101_143237_center_releases';
import * as migration_20270101_175831_nav_criteria_other_fields from './20270101_175831_nav_criteria_other_fields';

export const migrations = [
  {
    up: migration_20261002_214737_initial.up,
    down: migration_20261002_214737_initial.down,
    name: '20261002_214737_initial',
  },
  {
    up: migration_20261014_051732_courses_versions_lesson_plans.up,
    down: migration_20261014_051732_courses_versions_lesson_plans.down,
    name: '20261014_051732_courses_versions_lesson_plans',
  },
  {
    up: migration_20261014_052113_task_tree_and_theory_items.up,
    down: migration_20261014_052113_task_tree_and_theory_items.down,
    name: '20261014_052113_task_tree_and_theory_items',
  },
  {
    up: migration_20261014_052312_scenarios.up,
    down: migration_20261014_052312_scenarios.down,
    name: '20261014_052312_scenarios',
  },
  {
    up: migration_20261014_052625_frameworks_competencies_references.up,
    down: migration_20261014_052625_frameworks_competencies_references.down,
    name: '20261014_052625_frameworks_competencies_references',
  },
  {
    up: migration_20261014_053500_grading_scales_and_publishing.up,
    down: migration_20261014_053500_grading_scales_and_publishing.down,
    name: '20261014_053500_grading_scales_and_publishing',
  },
  {
    up: migration_20261014_053903_courseware_permissions.up,
    down: migration_20261014_053903_courseware_permissions.down,
    name: '20261014_053903_courseware_permissions',
  },
  {
    up: migration_20261015_025540_partners.up,
    down: migration_20261015_025540_partners.down,
    name: '20261015_025540_partners',
  },
  {
    up: migration_20261015_031917_partner_images.up,
    down: migration_20261015_031917_partner_images.down,
    name: '20261015_031917_partner_images',
  },
  {
    up: migration_20261015_040842_partner_links.up,
    down: migration_20261015_040842_partner_links.down,
    name: '20261015_040842_partner_links',
  },
  {
    up: migration_20261016_173341_teacher_resources.up,
    down: migration_20261016_173341_teacher_resources.down,
    name: '20261016_173341_teacher_resources',
  },
  {
    up: migration_20261016_180115_teacher_resource_descriptions_and_icons.up,
    down: migration_20261016_180115_teacher_resource_descriptions_and_icons.down,
    name: '20261016_180115_teacher_resource_descriptions_and_icons',
  },
  {
    up: migration_20261017_194306_cms_admin_role.up,
    down: migration_20261017_194306_cms_admin_role.down,
    name: '20261017_194306_cms_admin_role',
  },
  {
    up: migration_20261026_014802_sources_replace_references.up,
    down: migration_20261026_014802_sources_replace_references.down,
    name: '20261026_014802_sources_replace_references',
  },
  {
    up: migration_20261026_021707_scenario_positions_and_difficulty.up,
    down: migration_20261026_021707_scenario_positions_and_difficulty.down,
    name: '20261026_021707_scenario_positions_and_difficulty',
  },
  {
    up: migration_20261026_024810_course_enrolment_facts.up,
    down: migration_20261026_024810_course_enrolment_facts.down,
    name: '20261026_024810_course_enrolment_facts',
  },
  {
    up: migration_20261026_030346_credentials.up,
    down: migration_20261026_030346_credentials.down,
    name: '20261026_030346_credentials',
  },
  {
    up: migration_20261026_032117_course_prerequisites_and_credential_issued.up,
    down: migration_20261026_032117_course_prerequisites_and_credential_issued.down,
    name: '20261026_032117_course_prerequisites_and_credential_issued',
  },
  {
    up: migration_20261026_034520_edition_numbers.up,
    down: migration_20261026_034520_edition_numbers.down,
    name: '20261026_034520_edition_numbers',
  },
  {
    up: migration_20261028_143500_citation_place_and_title.up,
    down: migration_20261028_143500_citation_place_and_title.down,
    name: '20261028_143500_citation_place_and_title',
  },
  {
    up: migration_20261028_194448_edition_published_date.up,
    down: migration_20261028_194448_edition_published_date.down,
    name: '20261028_194448_edition_published_date',
  },
  {
    up: migration_20261028_200131_tighter_course_and_credential_rules.up,
    down: migration_20261028_200131_tighter_course_and_credential_rules.down,
    name: '20261028_200131_tighter_course_and_credential_rules',
  },
  {
    up: migration_20261028_204506_drop_exam_optional.up,
    down: migration_20261028_204506_drop_exam_optional.down,
    name: '20261028_204506_drop_exam_optional',
  },
  {
    up: migration_20261029_001816_positions_from_vnas.up,
    down: migration_20261029_001816_positions_from_vnas.down,
    name: '20261029_001816_positions_from_vnas',
  },
  {
    up: migration_20261029_033815_scenarios_pick_positions.up,
    down: migration_20261029_033815_scenarios_pick_positions.down,
    name: '20261029_033815_scenarios_pick_positions',
  },
  {
    up: migration_20261029_040720_temporary_short_names.up,
    down: migration_20261029_040720_temporary_short_names.down,
    name: '20261029_040720_temporary_short_names',
  },
  {
    up: migration_20261029_042847_positions_required_credentials.up,
    down: migration_20261029_042847_positions_required_credentials.down,
    name: '20261029_042847_positions_required_credentials',
  },
  {
    up: migration_20261102_164652_position_parent_facilities.up,
    down: migration_20261102_164652_position_parent_facilities.down,
    name: '20261102_164652_position_parent_facilities',
  },
  {
    up: migration_20261108_042342_task_knowledge_and_skill_statements.up,
    down: migration_20261108_042342_task_knowledge_and_skill_statements.down,
    name: '20261108_042342_task_knowledge_and_skill_statements',
  },
  {
    up: migration_20261108_050841_lesson_plans_hold_every_task.up,
    down: migration_20261108_050841_lesson_plans_hold_every_task.down,
    name: '20261108_050841_lesson_plans_hold_every_task',
  },
  {
    up: migration_20261108_054800_scenario_description_and_atctrainer.up,
    down: migration_20261108_054800_scenario_description_and_atctrainer.down,
    name: '20261108_054800_scenario_description_and_atctrainer',
  },
  {
    up: migration_20261108_061041_lesson_plan_resources.up,
    down: migration_20261108_061041_lesson_plan_resources.down,
    name: '20261108_061041_lesson_plan_resources',
  },
  {
    up: migration_20261108_183706_drop_lesson_plan_grade_boxes.up,
    down: migration_20261108_183706_drop_lesson_plan_grade_boxes.down,
    name: '20261108_183706_drop_lesson_plan_grade_boxes',
  },
  {
    up: migration_20261122_184941_scenario_events.up,
    down: migration_20261122_184941_scenario_events.down,
    name: '20261122_184941_scenario_events',
  },
  {
    up: migration_20261122_201012_citation_link.up,
    down: migration_20261122_201012_citation_link.down,
    name: '20261122_201012_citation_link',
  },
  {
    up: migration_20261122_203431_resource_note.up,
    down: migration_20261122_203431_resource_note.down,
    name: '20261122_203431_resource_note',
  },
  {
    up: migration_20261128_213009_lesson_outline.up,
    down: migration_20261128_213009_lesson_outline.down,
    name: '20261128_213009_lesson_outline',
  },
  {
    up: migration_20261203_015520_scale_point_numbers.up,
    down: migration_20261203_015520_scale_point_numbers.down,
    name: '20261203_015520_scale_point_numbers',
  },
  {
    up: migration_20261203_025031_lesson_plan_locations.up,
    down: migration_20261203_025031_lesson_plan_locations.down,
    name: '20261203_025031_lesson_plan_locations',
  },
  {
    up: migration_20261221_230416_airports.up,
    down: migration_20261221_230416_airports.down,
    name: '20261221_230416_airports',
  },
  {
    up: migration_20261221_234714_aircraft_classes.up,
    down: migration_20261221_234714_aircraft_classes.down,
    name: '20261221_234714_aircraft_classes',
  },
  {
    up: migration_20261222_002544_routes.up,
    down: migration_20261222_002544_routes.down,
    name: '20261222_002544_routes',
  },
  {
    up: migration_20261222_015200_adaptation_data.up,
    down: migration_20261222_015200_adaptation_data.down,
    name: '20261222_015200_adaptation_data',
  },
  {
    up: migration_20261225_203409_nav_criteria.up,
    down: migration_20261225_203409_nav_criteria.down,
    name: '20261225_203409_nav_criteria',
  },
  {
    up: migration_20261225_215127_adrs.up,
    down: migration_20261225_215127_adrs.down,
    name: '20261225_215127_adrs',
  },
  {
    up: migration_20261225_234328_cdrs.up,
    down: migration_20261225_234328_cdrs.down,
    name: '20261225_234328_cdrs',
  },
  {
    up: migration_20261225_235642_adaptation_data_cdrs.up,
    down: migration_20261225_235642_adaptation_data_cdrs.down,
    name: '20261225_235642_adaptation_data_cdrs',
  },
  {
    up: migration_20261226_005625_navigation_data.up,
    down: migration_20261226_005625_navigation_data.down,
    name: '20261226_005625_navigation_data',
  },
  {
    up: migration_20261226_154819_nasr_navigation.up,
    down: migration_20261226_154819_nasr_navigation.down,
    name: '20261226_154819_nasr_navigation',
  },
  {
    up: migration_20261226_185218_nasr_parts.up,
    down: migration_20261226_185218_nasr_parts.down,
    name: '20261226_185218_nasr_parts',
  },
  {
    up: migration_20261227_013500_adars.up,
    down: migration_20261227_013500_adars.down,
    name: '20261227_013500_adars',
  },
  {
    up: migration_20261227_060146_arrival_routes.up,
    down: migration_20261227_060146_arrival_routes.down,
    name: '20261227_060146_arrival_routes',
  },
  {
    up: migration_20261230_005738_optional_courses.up,
    down: migration_20261230_005738_optional_courses.down,
    name: '20261230_005738_optional_courses',
  },
  {
    up: migration_20261230_005838_simulators.up,
    down: migration_20261230_005838_simulators.down,
    name: '20261230_005838_simulators',
  },
  {
    up: migration_20261230_010238_atctrainer_scenarios.up,
    down: migration_20261230_010238_atctrainer_scenarios.down,
    name: '20261230_010238_atctrainer_scenarios',
  },
  {
    up: migration_20261230_012529_atctrainer_scenarios_job.up,
    down: migration_20261230_012529_atctrainer_scenarios_job.down,
    name: '20261230_012529_atctrainer_scenarios_job',
  },
  {
    up: migration_20261230_020219_airport_pilot_information.up,
    down: migration_20261230_020219_airport_pilot_information.down,
    name: '20261230_020219_airport_pilot_information',
  },
  {
    up: migration_20261230_025019_nasr_pilot_airports_switch.up,
    down: migration_20261230_025019_nasr_pilot_airports_switch.down,
    name: '20261230_025019_nasr_pilot_airports_switch',
  },
  {
    up: migration_20261230_034427_scenarios_pick_atctrainer.up,
    down: migration_20261230_034427_scenarios_pick_atctrainer.down,
    name: '20261230_034427_scenarios_pick_atctrainer',
  },
  {
    up: migration_20261230_041557_scenario_event_aircraft.up,
    down: migration_20261230_041557_scenario_event_aircraft.down,
    name: '20261230_041557_scenario_event_aircraft',
  },
  {
    up: migration_20261230_043858_scenario_event_flight_plan.up,
    down: migration_20261230_043858_scenario_event_flight_plan.down,
    name: '20261230_043858_scenario_event_flight_plan',
  },
  {
    up: migration_20261230_060539_airport_pages.up,
    down: migration_20261230_060539_airport_pages.down,
    name: '20261230_060539_airport_pages',
  },
  {
    up: migration_20261230_104037_books.up,
    down: migration_20261230_104037_books.down,
    name: '20261230_104037_books',
  },
  {
    up: migration_20261230_110848_book_pages.up,
    down: migration_20261230_110848_book_pages.down,
    name: '20261230_110848_book_pages',
  },
  {
    up: migration_20261230_140222_book_revisions.up,
    down: migration_20261230_140222_book_revisions.down,
    name: '20261230_140222_book_revisions',
  },
  {
    up: migration_20270101_065447_class_and_criteria_facilities.up,
    down: migration_20270101_065447_class_and_criteria_facilities.down,
    name: '20270101_065447_class_and_criteria_facilities',
  },
  {
    up: migration_20270101_080012_adar_named_records.up,
    down: migration_20270101_080012_adar_named_records.down,
    name: '20270101_080012_adar_named_records',
  },
  {
    up: migration_20270101_084159_adr_named_records.up,
    down: migration_20270101_084159_adr_named_records.down,
    name: '20270101_084159_adr_named_records',
  },
  {
    up: migration_20270101_091913_adar_other_fields.up,
    down: migration_20270101_091913_adar_other_fields.down,
    name: '20270101_091913_adar_other_fields',
  },
  {
    up: migration_20270101_120121_user_centers.up,
    down: migration_20270101_120121_user_centers.down,
    name: '20270101_120121_user_centers',
  },
  {
    up: migration_20270101_120520_route_centers.up,
    down: migration_20270101_120520_route_centers.down,
    name: '20270101_120520_route_centers',
  },
  {
    up: migration_20270101_143237_center_releases.up,
    down: migration_20270101_143237_center_releases.down,
    name: '20270101_143237_center_releases',
  },
  {
    up: migration_20270101_175831_nav_criteria_other_fields.up,
    down: migration_20270101_175831_nav_criteria_other_fields.down,
    name: '20270101_175831_nav_criteria_other_fields'
  },
];
