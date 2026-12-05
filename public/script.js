
document.addEventListener('DOMContentLoaded', () => {
    const form = document.querySelector('form');

    form.addEventListener('submit', (event) => {
        event.preventDefault();

        const name = form.querySelector('input[type="text"]').value;

        alert(`Thank you, ${name}! Your registration form was submitted.`);
        
        form.reset();
    });
});
