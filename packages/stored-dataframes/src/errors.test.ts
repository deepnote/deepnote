import { Field, Int32, Struct, Utf8 } from 'apache-arrow'
import { describe, expect, it } from 'vitest'
import {
  DataframeNotFoundError,
  DataframePageError,
  InvalidArrowFileError,
  UnservablePageError,
  UnsupportedArrowTypeError,
} from './errors'

class ForgedFooterError extends InvalidArrowFileError {
  static forgedFooter(): ForgedFooterError {
    return new ForgedFooterError('forged_footer', 'The footer points past the end of the file')
  }
}

class PageTooLargeError extends UnservablePageError {
  static pageTooLarge(): PageTooLargeError {
    return new PageTooLargeError('page_too_large', 'The page takes more than 8 MiB of JSON.')
  }
}

describe('consumer subclasses', () => {
  it('keeps the reason of an error a consumer defines', () => {
    const forgedFooter = ForgedFooterError.forgedFooter()
    const pageTooLarge = PageTooLargeError.pageTooLarge()

    expect(forgedFooter.reason).toBe('forged_footer')
    expect(forgedFooter).toBeInstanceOf(DataframePageError)
    expect(pageTooLarge.reason).toBe('page_too_large')
    expect(pageTooLarge).toBeInstanceOf(DataframePageError)
  })
})

describe('DataframeNotFoundError', () => {
  it('says the dataframe was not found', () => {
    expect(new DataframeNotFoundError().message).toBe('Dataframe not found')
  })
})

describe('error factories', () => {
  it.each<
    [
      string,
      InvalidArrowFileError | UnservablePageError,
      typeof InvalidArrowFileError | typeof UnservablePageError,
      string,
      string,
    ]
  >([
    [
      'InvalidArrowFileError.batchCountMismatch',
      InvalidArrowFileError.batchCountMismatch({ listed: 3, held: 2 }),
      InvalidArrowFileError,
      'batch_count_mismatch',
      "The manifest's batch_rows lists 3 batches but the frame holds 2",
    ],
    [
      'InvalidArrowFileError.undecodable',
      InvalidArrowFileError.undecodable('the footer is truncated'),
      InvalidArrowFileError,
      'undecodable',
      'Frame could not be decoded: the footer is truncated',
    ],
    [
      'UnservablePageError.lz4Compressed',
      UnservablePageError.lz4Compressed(),
      UnservablePageError,
      'lz4_compressed',
      'The stored dataframe is compressed with lz4, which the server cannot decode.',
    ],
    [
      'UnservablePageError.dateOutOfRange',
      UnservablePageError.dateOutOfRange(),
      UnservablePageError,
      'date_out_of_range',
      'The page holds a date or timestamp outside the years 0 to 9999, which the server cannot format.',
    ],
    [
      'UnsupportedArrowTypeError.unsupportedColumnType',
      UnsupportedArrowTypeError.unsupportedColumnType(new Utf8()),
      UnservablePageError,
      'unsupported_column_type',
      'The dataframe has an unsupported column type Utf8.',
    ],
  ])('%s gives its error class, reason and message', (_, error, errorClass, reason, message) => {
    expect(error).toBeInstanceOf(errorClass)
    expect(error).toMatchObject({ reason, message })
  })
})

describe('UnsupportedArrowTypeError', () => {
  it('names the struct type whose fields share a name', () => {
    const type = new Struct([new Field('x', new Int32()), new Field('x', new Utf8())])

    expect(UnsupportedArrowTypeError.duplicateStructField(type)).toMatchObject({
      reason: 'duplicate_struct_field',
      message: 'The dataframe has a struct with two fields of the same name, Struct<{x:Int32, x:Utf8}>.',
    })
  })
})
