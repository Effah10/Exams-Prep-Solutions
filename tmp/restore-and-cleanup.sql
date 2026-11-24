-- restore disposable paper/question
update exam_papers
set title = 'RELEASE-IMG 20261124-114756', updated_at = now()
where id = '92652944-4855-44e5-9fd8-bec355446f9b';

update questions
set question_text = 'Disposable stem for release image test.

![Unrelated figure](eps-asset:e01a78ed-9f56-4647-92e5-b9f4c7274d74/assets/abd98398-4528-43e8-b6c4-4f73e5d76b47/unrelated-figure.png)

![Replacement figure for paragraph 12](eps-asset:e01a78ed-9f56-4647-92e5-b9f4c7274d74/assets/abd98398-4528-43e8-b6c4-4f73e5d76b47/replace-p12-1795522810355.png)',
    updated_at = now()
where id = '0f90c7de-96d5-4584-a56b-35fbb7da011b';

delete from topics where slug = 'contrib-forbidden-topic';
delete from subjects where slug = 'contrib-forbidden-subject';

select title, status::text from exam_papers where id = '92652944-4855-44e5-9fd8-bec355446f9b';
select left(question_text, 100), status::text from questions where id = '0f90c7de-96d5-4584-a56b-35fbb7da011b';
