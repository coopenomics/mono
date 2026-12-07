import { InputType, Field } from '@nestjs/graphql';
import { validationMessage } from '@coopenomics/extension-kit';
import { IsNotEmpty, IsOptional, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { UpdateEntrepreneurDataInputDTO } from './update-entrepreneur-data-input.dto';
import { UpdateIndividualDataInputDTO } from './update-individual-data-input.dto';
import { UpdateOrganizationDataInputDTO } from './update-organization-data-input.dto';

@InputType('UpdateAccountInput')
export class UpdateAccountInputDTO {
  @Field({ description: 'Имя пользователя' })
  @IsNotEmpty({ message: validationMessage('account.updateAccountInput.fieldUsernameRequired') })
  username!: string;

  @Field({ nullable: true, description: 'Имя аккаунта реферера' })
  @IsOptional()
  referer?: string;

  @Field({ nullable: true, description: 'Публичный ключ' })
  @IsOptional()
  public_key?: string;

  @Field(() => UpdateEntrepreneurDataInputDTO, { nullable: true, description: 'Данные индивидуального предпринимателя' })
  @ValidateNested()
  @Type(() => UpdateEntrepreneurDataInputDTO)
  @IsOptional()
  entrepreneur_data?: UpdateEntrepreneurDataInputDTO;

  @Field(() => UpdateIndividualDataInputDTO, { nullable: true, description: 'Данные физического лица' })
  @ValidateNested()
  @Type(() => UpdateIndividualDataInputDTO)
  @IsOptional()
  individual_data?: UpdateIndividualDataInputDTO;

  @Field(() => UpdateOrganizationDataInputDTO, { nullable: true, description: 'Данные организации' })
  @ValidateNested()
  @Type(() => UpdateOrganizationDataInputDTO)
  @IsOptional()
  organization_data?: UpdateOrganizationDataInputDTO;

  @Field({
    nullable: true,
    description: 'Код нового адреса пайщика в государственном адресном реестре: адрес выбран из подсказок',
  })
  @IsOptional()
  address_id?: string;

  @ValidateIf((o: UpdateAccountInputDTO) => !o.entrepreneur_data && !o.individual_data && !o.organization_data)
  @IsNotEmpty({
    message: validationMessage('account.updateAccountInput.atLeastOneDataRequired'),
  })
  validateOneTypePresent!: boolean;
}
