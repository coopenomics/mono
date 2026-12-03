/** Документ вместе с подписями и исходником — то, что резолвер отдаёт пайщику. */
import { Directive, Field, ObjectType } from '@nestjs/graphql';
import { ValidateNested } from 'class-validator';
import { GeneratedDocumentDTO } from './generated-document.dto';
import { SignedDigitalDocumentDTO } from './signed-digital-document.dto';

@ObjectType('DocumentAggregate')
@Directive('@shareable')
export class DocumentAggregateDTO {
  @Field(() => String)
  hash!: string;

  @Field(() => SignedDigitalDocumentDTO)
  @ValidateNested()
  document!: SignedDigitalDocumentDTO;

  @Field(() => GeneratedDocumentDTO, { nullable: true })
  rawDocument?: GeneratedDocumentDTO;

  /**
   * Принимает любой агрегат нужной формы: доменный из ядра, результат порта
   * документов `buildAggregate` у приложения. Номинальной связи с ними нет.
   */
  constructor(data?: { hash: string; document: any; rawDocument?: any }) {
    if (data) {
      this.hash = data.hash;
      this.document = new SignedDigitalDocumentDTO(data.document);
      if (data.rawDocument) {
        this.rawDocument = new GeneratedDocumentDTO(data.rawDocument);
      }
    }
  }
}
