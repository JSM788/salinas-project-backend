import { Body, Controller, Param, Query, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Endpoint } from '../../../../common/decorators/endpoint.decorator';
import { CurrentPrincipal } from '../../../../common/decorators/principal.decorator';
import { OperationKey } from '../../../../common/decorators/operation-key.decorator';
import { SessionGuard } from '../../../../common/guards/session.guard';
import { ZodValidationPipe } from '../../../../common/http/zod-validation.pipe';
import { Principal } from '../../../../common/types/principal';
import { JsonResponse } from '../../../../common/types/http';
import {
  evidenceSchema,
  idSchema,
  visitResponseSchema,
} from '../../visits/dto/visit.dto';
import {
  CreatePauseReasonDto,
  createPauseReasonSchema,
  pauseReasonResponseSchema,
  UpdatePauseReasonDto,
  updatePauseReasonSchema,
  workdayPauseResponseSchema,
} from '../../workdays/dto/pause.dto';
import { pageResultSchema } from '../../../../common/pagination';
import {
  FieldFilters,
  TeamSchedule,
  fieldCustomersSchema,
  fieldFiltersSchema,
  fieldMemberSchema,
  teamAgendaSchema,
  teamScheduleSchema,
  teamWorkdaysSchema,
  fieldMembersPageSchema,
  fieldCustomersPageSchema,
  teamAgendaPageSchema,
  teamWorkdaysPageSchema,
  rescheduleVisitSchema,
  cancelVisitSchema,
  RescheduleVisit,
  CancelVisit,
  syncWeeklyRoutesSchema,
  syncWeeklyRoutesResponseSchema,
  SyncWeeklyRoutesDto,
  createQuotaRequestSchema,
  CreateQuotaRequestDto,
  quotaRequestQuerySchema,
  QuotaRequestQueryDto,
  reviewQuotaRequestSchema,
  ReviewQuotaRequestDto,
  reviewQuotaRequestItemSchema,
  ReviewQuotaRequestItemDto,
  quotaRequestResponseSchema,
  quotaRequestItemRowSchema,
  quotaRequestsPageSchema,
  quotaRequestItemsPageSchema,
} from '../dto/field-management.dto';
import { FieldManagementService } from '../services/field-management.service';

@Controller('v1/field-operations')
@UseGuards(SessionGuard)
export class FieldManagementController {
  constructor(private readonly management: FieldManagementService) {}

  @Endpoint({
    method: 'get',
    path: 'members',
    query: fieldFiltersSchema,
    output: fieldMembersPageSchema,
  })
  members(@CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(fieldFiltersSchema)) filters: FieldFilters) {
    return this.management.members(principal, filters);
  }

  @Endpoint({
    method: 'get',
    path: 'members/:id/customers',
    query: fieldFiltersSchema,
    output: fieldCustomersPageSchema,
  })
  customers(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Query(new ZodValidationPipe(fieldFiltersSchema)) filters: FieldFilters,
  ) {
    return this.management.customers(principal, id, filters);
  }

  @Endpoint({
    method: 'get',
    path: 'agenda',
    query: fieldFiltersSchema,
    output: teamAgendaPageSchema,
  })
  agenda(
    @CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(fieldFiltersSchema)) filters: FieldFilters,
  ) {
    return this.management.agenda(principal, filters);
  }

  @Endpoint({
    method: 'get',
    path: 'workdays',
    query: fieldFiltersSchema,
    output: teamWorkdaysPageSchema,
  })
  workdays(
    @CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(fieldFiltersSchema)) filters: FieldFilters,
  ) {
    return this.management.workdays(principal, filters);
  }

  @Endpoint({
    method: 'post',
    path: 'visits',
    input: teamScheduleSchema,
    output: visitResponseSchema,
    operationKey: true,
  })
  schedule(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Body(new ZodValidationPipe(teamScheduleSchema)) input: TeamSchedule,
  ) {
    return this.management.schedule(principal, key, input);
  }

  @Endpoint({ method: 'post', path: 'visits/:id/reschedule', input: rescheduleVisitSchema, output: visitResponseSchema, operationKey: true })
  reschedule(@CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Body(new ZodValidationPipe(rescheduleVisitSchema)) input: RescheduleVisit) {
    return this.management.reschedule(principal, key, id, input);
  }

  @Endpoint({ method: 'post', path: 'visits/:id/cancel', input: cancelVisitSchema, output: visitResponseSchema, operationKey: true })
  cancel(@CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Body(new ZodValidationPipe(cancelVisitSchema)) input: CancelVisit) {
    return this.management.cancel(principal, key, id, input);
  }

  @Endpoint({
    method: 'post',
    path: 'routes/sync',
    input: syncWeeklyRoutesSchema,
    output: syncWeeklyRoutesResponseSchema,
    operationKey: true,
  })
  syncWeeklyRoutes(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Body(new ZodValidationPipe(syncWeeklyRoutesSchema))
    input: SyncWeeklyRoutesDto,
  ) {
    return this.management.syncWeeklyRoutes(principal, key, input);
  }

  @Endpoint({
    method: 'get',
    path: 'visits/:id/evidence',
    output: evidenceSchema.nullable(),
  })
  async evidence(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Res() response: JsonResponse,
  ): Promise<void> {
    response.json(await this.management.evidence(principal, id));
  }

  @Endpoint({
    method: 'get',
    path: 'pause-reasons',
    output: z.array(pauseReasonResponseSchema),
  })
  listPauseReasons(@CurrentPrincipal() principal: Principal) {
    return this.management.listPauseReasons(principal);
  }

  @Endpoint({
    method: 'post',
    path: 'pause-reasons',
    input: createPauseReasonSchema,
    output: pauseReasonResponseSchema,
    operationKey: true,
  })
  createPauseReason(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Body(new ZodValidationPipe(createPauseReasonSchema))
    input: CreatePauseReasonDto,
  ) {
    return this.management.createPauseReason(principal, key, input);
  }

  @Endpoint({
    method: 'post',
    path: 'pause-reasons/:id',
    input: updatePauseReasonSchema,
    output: pauseReasonResponseSchema,
    operationKey: true,
  })
  updatePauseReason(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Body(new ZodValidationPipe(updatePauseReasonSchema))
    input: UpdatePauseReasonDto,
  ) {
    return this.management.updatePauseReason(principal, key, id, input);
  }

  @Endpoint({
    method: 'get',
    path: 'close-reasons',
    output: z.array(pauseReasonResponseSchema),
  })
  listCloseReasons(@CurrentPrincipal() principal: Principal) {
    return this.management.listCloseReasons(principal);
  }

  @Endpoint({
    method: 'post',
    path: 'close-reasons',
    input: createPauseReasonSchema,
    output: pauseReasonResponseSchema,
    operationKey: true,
  })
  createCloseReason(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Body(new ZodValidationPipe(createPauseReasonSchema))
    input: CreatePauseReasonDto,
  ) {
    return this.management.createCloseReason(principal, key, input);
  }

  @Endpoint({
    method: 'post',
    path: 'close-reasons/:id',
    input: updatePauseReasonSchema,
    output: pauseReasonResponseSchema,
    operationKey: true,
  })
  updateCloseReason(
    @CurrentPrincipal() principal: Principal,
    @OperationKey() key: string,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Body(new ZodValidationPipe(updatePauseReasonSchema))
    input: UpdatePauseReasonDto,
  ) {
    return this.management.updateCloseReason(principal, key, id, input);
  }

  @Endpoint({
    method: 'get',
    path: 'workday-pauses',
    query: fieldFiltersSchema,
    output: pageResultSchema(workdayPauseResponseSchema),
  })
  workdayPauses(
    @CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(fieldFiltersSchema)) filters: FieldFilters,
  ) {
    return this.management.workdayPauses(principal, filters);
  }

  @Endpoint({
    method: 'get',
    path: 'quota-requests',
    query: quotaRequestQuerySchema,
    output: quotaRequestsPageSchema,
  })
  listQuotaRequests(
    @CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(quotaRequestQuerySchema))
    query: QuotaRequestQueryDto,
  ) {
    return this.management.listQuotaRequests(principal, query);
  }

  @Endpoint({
    method: 'post',
    path: 'quota-requests',
    input: createQuotaRequestSchema,
    output: quotaRequestResponseSchema,
  })
  createQuotaRequest(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodValidationPipe(createQuotaRequestSchema))
    input: CreateQuotaRequestDto,
  ) {
    return this.management.createQuotaRequest(principal, input);
  }

  @Endpoint({
    method: 'get',
    path: 'quota-requests/items',
    query: quotaRequestQuerySchema,
    output: quotaRequestItemsPageSchema,
  })
  listQuotaRequestItems(
    @CurrentPrincipal() principal: Principal,
    @Query(new ZodValidationPipe(quotaRequestQuerySchema))
    query: QuotaRequestQueryDto,
  ) {
    return this.management.listQuotaRequestItems(principal, query);
  }

  @Endpoint({
    method: 'post',
    path: 'quota-requests/items/:itemId/review',
    input: reviewQuotaRequestItemSchema,
    output: quotaRequestItemRowSchema,
  })
  reviewQuotaRequestItem(
    @CurrentPrincipal() principal: Principal,
    @Param('itemId', new ZodValidationPipe(idSchema)) itemId: string,
    @Body(new ZodValidationPipe(reviewQuotaRequestItemSchema))
    input: ReviewQuotaRequestItemDto,
  ) {
    return this.management.reviewQuotaRequestItem(principal, itemId, input);
  }

  @Endpoint({
    method: 'post',
    path: 'quota-requests/:id/review',
    input: reviewQuotaRequestSchema,
    output: quotaRequestResponseSchema,
  })
  reviewQuotaRequest(
    @CurrentPrincipal() principal: Principal,
    @Param('id', new ZodValidationPipe(idSchema)) id: string,
    @Body(new ZodValidationPipe(reviewQuotaRequestSchema))
    input: ReviewQuotaRequestDto,
  ) {
    return this.management.reviewQuotaRequest(principal, id, input);
  }
}
